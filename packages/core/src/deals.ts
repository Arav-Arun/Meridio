import type { Payer } from "./account.ts";
import { type Api, MeridioError } from "./api.ts";
import { type Bytes, fromBase64Url, random, sha256, toBase64Url, toHex } from "./bytes.ts";
import { dealCalls, dealId, type Terms } from "./deal.ts";
import { type OpenedEnvelope, openText, readEnvelope, sealText, writeEnvelope } from "./envelope.ts";
import { type Progress, storeFiles, unlockFiles } from "./files.ts";
import { passKeys, type PassKeys, readPass } from "./pass.ts";
import type { Network } from "./rules.ts";

/** The words of a deal. Only people with the link can read them. */
export interface Agreement {
  title: string;
  scope: string;
  maker: string;
  client: string;
  /** One name for each stage. */
  stages: string[];
}

/** Everything the maker chooses. The rest of the terms is worked out. */
export type Offer = Pick<Terms, "deposit" | "lasts" | "review" | "signBy" | "stages"> & { agreement: Agreement };

export interface Delivery {
  stage: number;
  content: Bytes;
  envelope: OpenedEnvelope;
  /** What the client asked for instead, when they sent it back. */
  changes?: string;
  /** Present once Stellar has recorded the payment. */
  half?: Bytes;
}

export interface Deal {
  /** Its name on our server. */
  room: string;
  /** Its name on Stellar. */
  id: Bytes;
  keys: PassKeys;
  terms: Terms;
  agreement: Agreement;
  deliveries: Delivery[];
  /** Missing until both sides have signed. */
  signed?: { client: string; endsAt: number; held: bigint; paid: number; reviewEnds?: number };
  split?: { from: string; toMaker: bigint };
  /** Grows with every change, so a screen can wait for the next one. */
  version: number;
}

/** How a deal travels between the server and the app. Bytes are base64url and amounts are decimal text. */
export interface DealWire {
  version: number;
  terms: TermsWire;
  agreement: string;
  deliveries: { stage: number; envelope: string; changes?: string; half?: string }[];
  signed?: { client: string; endsAt: number; held: string; paid: number; reviewEnds?: number };
  split?: { from: string; toMaker: string };
}

export type TermsWire = Omit<Terms, "agreement" | "deposit" | "stages" | "token"> & { deposit: string; stages: string[] };

/** An offer's signature has to outlive `signBy`, so assume ledgers close faster than they do. */
const SECONDS_PER_LEDGER = 3;
const SPLIT_LEDGERS = 60_000;

export class Deals {
  private readonly api: Api;
  private readonly network: Network;

  constructor(api: Api, network: Network) {
    this.api = api;
    this.network = network;
  }

  /** Signs the terms and stores the offer. Nothing reaches Stellar until the client signs too. Returns the link's secret. */
  async offer({ agreement, ...chosen }: Offer, maker: Payer): Promise<Bytes> {
    const keys = passKeys();
    const sealed = await sealText(keys.aboutKey, agreement);
    const terms: Terms = { ...chosen, agreement: await sha256(sealed), maker: maker.address, token: this.network.token };
    const ledgers = Math.ceil((terms.signBy - Date.now() / 1000) / SECONDS_PER_LEDGER);
    const auth = await this.api.permit(maker, dealCalls.offer(this.network, terms), ledgers);
    await this.api.post(`/deals/${roomOf(keys)}`, { agreement: toBase64Url(sealed), terms: toWire(terms), auth });
    return keys.secret;
  }

  /** Reads a deal. With `after`, waits a while for something newer than that version. */
  async look(code: string, after?: number, signal?: AbortSignal): Promise<Deal> {
    const keys = readPass(code);
    const room = roomOf(keys);
    const wire = await this.api.get<DealWire>(`/deals/${room}${after === undefined ? "" : `?after=${after}`}`, signal);
    const sealed = fromBase64Url(wire.agreement);
    const terms = await fromWire(wire.terms, sealed, this.network);
    const deliveries = wire.deliveries.map(async ({ stage, envelope, changes, half }) => {
      const bytes = fromBase64Url(envelope);
      return {
        stage,
        content: await sha256(bytes),
        envelope: await readEnvelope(keys, bytes),
        ...(changes && { changes: await openText<string>(keys.aboutKey, fromBase64Url(changes)) }),
        ...(half && { half: fromBase64Url(half) }),
      };
    });
    return {
      room,
      id: await dealId(terms),
      keys,
      terms,
      agreement: await openText<Agreement>(keys.aboutKey, sealed),
      deliveries: await Promise.all(deliveries),
      version: wire.version,
      ...(wire.signed && { signed: { ...wire.signed, held: BigInt(wire.signed.held) } }),
      ...(wire.split && { split: { ...wire.split, toMaker: BigInt(wire.split.toMaker) } }),
    };
  }

  /** The second signature. The deposit is paid and the rest is held in the same transaction. */
  async sign({ room, terms }: Deal, client: Payer): Promise<{ tx: string }> {
    const auth = await this.api.permit(client, dealCalls.sign(this.network, terms, client.address));
    return this.api.post(`/deals/${room}/sign`, { client: client.address, auth });
  }

  async withdraw({ room, terms }: Deal, maker: Payer): Promise<{ tx: string }> {
    return this.api.post(`/deals/${room}/withdraw`, { auth: await this.api.permit(maker, dealCalls.withdraw(this.network, terms)) });
  }

  /** Hands in locked files for the next stage. The client sees what's inside, but can't open it yet. */
  async deliver(deal: Deal, files: File[], note: string, maker: Payer, onProgress?: (progress: Progress) => void): Promise<{ tx: string }> {
    const stored = await storeFiles(this.api, files, onProgress);
    const half = random(32);
    const about = { files: stored.files, ...(note && { note }) };
    const envelope = await writeEnvelope(deal.keys, half, stored.blob, stored.key, about);
    const call = dealCalls.deliver(this.network, deal.id, await sha256(envelope), await sha256(half));
    const auth = await this.api.permit(maker, call);
    return this.api.post(`/deals/${deal.room}/deliver`, { envelope: toBase64Url(envelope), half: toBase64Url(half), auth });
  }

  /** Pays for this delivery and reveals its key, in one transaction. */
  async accept(deal: Deal, delivery: Delivery, client: Payer): Promise<{ tx: string }> {
    const auth = await this.api.permit(client, dealCalls.accept(this.network, deal.id, delivery.content));
    return this.api.post(`/deals/${deal.room}/accept`, { auth });
  }

  async askChanges(deal: Deal, delivery: Delivery, note: string, client: Payer): Promise<{ tx: string }> {
    const auth = await this.api.permit(client, dealCalls.askChanges(this.network, deal.id, delivery.content));
    return this.api.post(`/deals/${deal.room}/changes`, { note: toBase64Url(await sealText(deal.keys.aboutKey, note)), auth });
  }

  /** Offers to end the deal and divide what is left. It happens once the other side signs the same amount. */
  async split({ room, id }: Deal, toMaker: bigint, payer: Payer): Promise<{ tx?: string }> {
    const auth = await this.api.permit(payer, dealCalls.split(this.network, id, toMaker), SPLIT_LEDGERS);
    return this.api.post(`/deals/${room}/split`, { from: payer.address, toMaker: String(toMaker), auth });
  }

  /** Downloads and unlocks a paid delivery. */
  async open({ envelope, half }: Delivery): Promise<File[]> {
    if (!half) throw new MeridioError("needs-payment");
    const [key, locked] = await Promise.all([envelope.fileKey(half), this.api.download(envelope.blob)]);
    return unlockFiles(locked, key, envelope.about.files);
  }
}

const roomOf = (keys: PassKeys): string => toHex(keys.claim.public);

export const toWire = ({ deposit, stages, lasts, maker, review, signBy }: Terms): TermsWire => ({
  deposit: String(deposit),
  stages: stages.map(String),
  lasts,
  maker,
  review,
  signBy,
});

/** Both sides rebuild the terms from the sealed agreement itself, so neither has to trust a fingerprint they were sent. */
export async function fromWire({ deposit, stages, ...rest }: TermsWire, sealed: Bytes, network: Network): Promise<Terms> {
  return { ...rest, deposit: BigInt(deposit), stages: stages.map(BigInt), agreement: await sha256(sealed), token: network.token };
}
