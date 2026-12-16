import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentPayload, PaymentRequired, PaymentRequirements } from "@x402/core/types";
import { type BoxKeys, boxKeys, type Bytes, ContractRefused, driveInterface, type FoundFile, fromBase64Url, fromHex, type Network, openTree, passesIn, type Reader, readContent, readEnvelope, Role, type Sharing, toBase64Url, toHex } from "@meridio/core";
import { Address, scValToNative, Transaction, xdr } from "@stellar/stellar-sdk";
import type { Relayer } from "./relayer.ts";

// x402 lets a program pay for a web address: it asks, hears the price, signs a payment, and asks again. We don't need
// anyone in the middle to settle it. The drive contract takes the signed payment and lets the buyer in at the same
// time, so nobody can end up with only one of the two. See https://x402.org and docs/x402.md.

const VERSION = 2;
/** The contract's "there is no such folder". */
const NOT_FOUND = 1;
/** How long a program may take to pay, in seconds. */
const PAY_WITHIN = 120;

export interface Delivery {
  title: string;
  /** Unix time in seconds, or null when access never ends. */
  until: number | null;
  buyer: string;
  transaction: string;
  files: { name: string; type: string; size: number; sha256: string; url: string }[];
}

/** Why a payment wasn't taken. The program can read it and try again. */
export class PaymentRefused extends Error {}

interface Parts {
  network: Network;
  reader: Reader;
  relayer: Pick<Relayer, "call" | "isPayer">;
  /** The shop's own keys come from this, and the addresses that files are sent from are signed with it. */
  secret: Bytes;
  /** Where the outside world finds this server. */
  publicUrl: string;
}

export class AgentShop {
  private readonly parts: Parts;
  private readonly name: PaymentRequirements["network"];
  private readonly boxes: BoxKeys;

  constructor(parts: Parts) {
    this.parts = parts;
    this.name = parts.network.passphrase.startsWith("Test") ? "stellar:testnet" : "stellar:pubnet";
    this.boxes = boxKeys(this.make("boxes"));
  }

  /** A seller locks a pass for this key. Without one, the shop can't open a folder any more than a stranger can. */
  get publicKey(): Bytes {
    return this.boxes.public;
  }

  get chainName(): PaymentRequirements["network"] {
    return this.name;
  }

  /** The price of a folder, in the words of x402. Nothing if it isn't for sale to programs. */
  async quote(folder: string): Promise<PaymentRequired | undefined> {
    const { reader: { chain, blocks }, network, publicUrl } = this.parts;
    const id = fromHex(folder, 32);
    const [sharing, view] = await Promise.all([chain.drive("sharing", { id }), chain.drive("view", { id, who: network.drive })]).catch(missing);
    const [offer] = sharing?.offer ?? [];
    // A payment over x402 goes to one account, and programs know these two kinds of money.
    if (!view || !offer || offer.payees.length !== 1 || ![network.usdc, network.xlm].includes(offer.token)) return undefined;
    const { listing } = await readEnvelope(blocks, new Uint8Array(view.folder.content), folder);
    if (!listing || !(await this.passFor(sharing!))) return undefined;
    const size = `${listing.files} ${listing.files === 1 ? "file" : "files"}, ${listing.bytes} bytes`;
    const lasts = offer.days === 0 ? "Access never ends" : `Access lasts ${offer.days} days`;
    return {
      x402Version: VERSION,
      error: "Payment required",
      resource: { url: `${publicUrl}/x402/${folder}`, description: [listing.title, listing.about, size, lasts].filter(Boolean).join(". "), mimeType: "application/json", serviceName: "Meridio" },
      accepts: [
        {
          scheme: "exact",
          network: this.name,
          asset: offer.token,
          amount: offer.price.toString(),
          payTo: offer.payees[0]!.to,
          maxTimeoutSeconds: PAY_WITHIN,
          extra: { areFeesSponsored: true, days: offer.days, title: listing.title },
        },
      ],
    };
  }

  /** Takes a signed payment and hands over the files. */
  async buy(folder: string, { accepts: [price] }: PaymentRequired, payment: PaymentPayload): Promise<Delivery> {
    const { reader: { chain }, network, relayer } = this.parts;
    const { buyer, entry } = readPayment(payment, price!);
    if (relayer.isPayer(buyer)) throw new PaymentRefused("This account can't buy");
    // Opened before any money moves, so that nobody pays for something we can't hand over.
    const files = await this.filesIn(folder);
    if (!files) throw new PaymentRefused("This isn't for sale any more");
    const { days, title } = price!.extra as { days: number; title: string };
    const id = fromHex(folder, 32);
    const args = driveInterface.args("buy_x402", { by: buyer, id, price: BigInt(price!.amount), days });
    const transaction = await relayer.call(network.drive, "buy_x402", args, [entry]).catch((error: unknown) => {
      throw error instanceof ContractRefused ? new PaymentRefused("Stellar refused the payment. Check the balance, and sign a new payment for each try.") : error;
    });
    const { access } = await chain.drive("view", { id, who: buyer });
    return { title, until: access.until === null ? null : Number(access.until), buyer, transaction, files: files.map((file) => this.describe(folder, buyer, file)) };
  }

  /** One file that was paid for. Stellar is asked each time, so the address stops working when access ends. */
  async open(folder: string, file: string, buyer: string, pass: string): Promise<{ file: FoundFile["latest"]; pieces: AsyncGenerator<Bytes, void> } | undefined> {
    const expected = Buffer.from(this.ticketFor(folder, buyer));
    const given = Buffer.from(pass);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
    const { chain, blocks } = this.parts.reader;
    if ((await chain.drive("view", { id: fromHex(folder, 32), who: buyer })).access.role === Role.None) return undefined;
    const found = (await this.filesIn(folder))?.find(({ id }) => id === file);
    return found && { file: found.latest, pieces: readContent(blocks, found.latest) };
  }

  private describe(folder: string, buyer: string, { id, path, latest: { name, type, size, sha256 } }: FoundFile): Delivery["files"][number] {
    const query = new URLSearchParams({ buyer, pass: this.ticketFor(folder, buyer) });
    return { name: [...path, name].join("/"), type, size, sha256: toHex(fromBase64Url(sha256)), url: `${this.parts.publicUrl}/x402/${folder}/files/${encodeURIComponent(id)}?${query}` };
  }

  /** The pass that the seller gave the shop, if it's still there. */
  private async passFor({ people }: Pick<Sharing, "people">) {
    return (await passesIn(this.parts.reader.blocks, this.boxes, people))[0];
  }

  /** Opens the folder like any other guest: with the pass, and with two keepers that check it on Stellar. */
  private async filesIn(folder: string): Promise<FoundFile[] | undefined> {
    const { reader } = this.parts;
    const held = await this.passFor(await reader.chain.drive("sharing", { id: fromHex(folder, 32) }));
    if (!held) return undefined;
    const { pass, about } = held;
    return (await openTree(reader, { account: pass.address, boxes: pass.boxes, pass }, folder, fromBase64Url(about.half))).files;
  }

  /** Only whoever paid is told this. It names the buyer, whose access on Stellar still decides. */
  private ticketFor(folder: string, buyer: string): string {
    return toBase64Url(this.make(`${folder}/${buyer}`));
  }

  private make(what: string): Bytes {
    return new Uint8Array(createHmac("sha256", this.parts.secret).update(`meridio/v1/x402/${what}`).digest());
  }
}

function missing(error: unknown): [] {
  if (error instanceof ContractRefused && error.code === NOT_FOUND) return [];
  throw error;
}

/**
 * Finds who pays and what they signed. The contract and the token check the payment again, so this is here to turn bad
 * ones away early, and to make sure we never carry a signature for anything other than this payment.
 */
export function readPayment({ x402Version, accepted, payload }: PaymentPayload, price: PaymentRequirements): { buyer: string; entry: xdr.SorobanAuthorizationEntry } {
  const agreed = (["scheme", "network", "asset", "amount", "payTo"] as const).every((field) => accepted?.[field] === price[field]);
  if (x402Version !== VERSION || !agreed || accepted.extra?.days !== price.extra.days) throw new PaymentRefused("The price changed, or this isn't a payment for it");
  const entry = onlyEntry(payload);
  const credentials = entry.credentials;
  const signed = entry.rootInvocation;
  const call = signed.function;
  const isPayment = call.type === "sorobanAuthorizedFunctionTypeContractFn" && signed.subInvocations.length === 0;
  if (!isPayment || (credentials.type !== "sorobanCredentialsAddress" && credentials.type !== "sorobanCredentialsAddressV2")) throw new PaymentRefused("This isn't a signed payment");
  const buyer = Address.fromScAddress(credentials.type === "sorobanCredentialsAddress" ? credentials.address.address : credentials.addressV2.address).toString();
  const { contractAddress, functionName, args } = call.contractFn;
  const [from, to, amount, ...more] = args.map((arg) => scValToNative(arg) as unknown);
  const fits = Address.fromScAddress(contractAddress).toString() === price.asset && functionName.toString() === "transfer" && from === buyer && to === price.payTo && amount === BigInt(price.amount) && more.length === 0;
  if (!fits) throw new PaymentRefused("The signed payment is for something else");
  return { buyer, entry };
}

function onlyEntry(payload: PaymentPayload["payload"]): xdr.SorobanAuthorizationEntry {
  try {
    const [operation, ...others] = new Transaction(payload.transaction as string, "").operations;
    const auth = operation?.type === "invokeHostFunction" ? (operation.auth ?? []) : [];
    if (others.length === 0 && auth.length === 1) return auth[0]!;
  } catch {
    // Not a transaction at all.
  }
  throw new PaymentRefused("Expected one transaction with one signed payment");
}
