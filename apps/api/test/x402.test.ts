import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import { type Blocks, type Bytes, concat, fromHex, joinHalves, lockFor, random, Role, storeContent, testnet, toBase64Url, toHex, writeDocument } from "@meridio/core";
import { Account, Address, Keypair, nativeToScVal, Operation, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { createApp, type Services } from "../src/app.ts";
import { Keeper } from "../src/keeper.ts";
import { Limits } from "../src/limits.ts";
import { AgentShop, PaymentRefused, readPayment } from "../src/x402.ts";

const agent = Keypair.random().publicKey();
const seller = StrKey.encodeContract(Buffer.from(random(32)));
const price: PaymentRequirements = { scheme: "exact", network: "stellar:testnet", asset: testnet.usdc, amount: "20000000", payTo: seller, maxTimeoutSeconds: 120, extra: { days: 7, title: "Notes" } };

interface Signed {
  token?: string;
  method?: string;
  to?: string;
  amount?: bigint;
  entries?: number;
  inside?: boolean;
}

/** A payment as the standard client builds it. The signature itself is for Stellar to check. */
function payment({ token = testnet.usdc, method = "transfer", to = seller, amount = 20_000_000n, entries = 1, inside = false }: Signed = {}, accepted = price): PaymentPayload {
  const args = [new Address(agent).toScVal(), new Address(to).toScVal(), nativeToScVal(amount, { type: "i128" })];
  const call = (subInvocations: xdr.SorobanAuthorizedInvocation[]) =>
    new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: new Address(token).toScAddress(), functionName: method, args })),
      subInvocations,
    });
  const credentials = xdr.SorobanCredentials.sorobanCredentialsAddress(
    new xdr.SorobanAddressCredentials({ address: new Address(agent).toScAddress(), nonce: 1n, signatureExpirationLedger: 1, signature: xdr.ScVal.scvVoid() }),
  );
  const entry = new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: call(inside ? [call([])] : []) });
  const operation = Operation.invokeContractFunction({ contract: token, function: method, args, auth: Array.from({ length: entries }, () => entry) });
  const transaction = new TransactionBuilder(new Account(agent, "0"), { fee: "100", networkPassphrase: testnet.passphrase }).addOperation(operation).setTimeout(30).build();
  return { x402Version: 2, accepted, payload: { transaction: transaction.toXDR() } };
}

test("takes exactly the payment that was asked for", () => {
  assert.equal(readPayment(payment(), price).buyer, agent);
  const wrong = [
    payment({ amount: 19_999_999n }),
    payment({ to: agent }),
    payment({ token: testnet.xlm }),
    payment({ method: "approve" }),
    payment({ entries: 0 }),
    payment({ entries: 2 }),
    payment({ inside: true }),
    payment({}, { ...price, amount: "1" }),
    payment({}, { ...price, extra: { ...price.extra, days: 30 } }),
    { ...payment(), payload: { transaction: "nonsense" } },
    { ...payment(), payload: {} },
    { ...payment(), x402Version: 1 },
    {} as PaymentPayload,
  ];
  for (const bad of wrong) assert.throws(() => readPayment(bad, price), PaymentRefused);
});

/** A small shop: one folder for sale with a file in it, a folder inside, and one from elsewhere that was only listed. */
async function world() {
  const kept = new Map<string, Bytes>();
  const hash = (block: Bytes) => new Uint8Array(createHash("sha256").update(block).digest());
  const blocks: Blocks = {
    put: async (block) => (kept.set(toHex(hash(block)), block), hash(block)),
    get: async (name) => kept.get(toHex(name))!,
  };
  const ids = { shop: toHex(random(32)), inside: toHex(random(32)), elsewhere: toHex(random(32)) };
  const halves = { shop: random(32), inside: random(32), elsewhere: random(32) };
  const roles = new Map<string, Role>();
  const onSale = { now: true };
  const folders = new Map<string, object>();
  const chain = {
    network: testnet,
    directory: async () => null,
    drive: async (method: string, { id, who }: { id: Uint8Array; who: string }) => {
      const offer = { token: testnet.usdc, price: 20_000_000n, days: 7, payees: [{ to: seller, share: 10_000 }] };
      if (method === "sharing") return { offer: onSale.now && toHex(id) === ids.shop ? [offer] : [] };
      return { folder: folders.get(toHex(id)), access: { role: roles.get(who) ?? Role.None, until: 1_900_000_000n } };
    },
  } as never;
  const secret = new Uint8Array(32).fill(7);
  const keeper = new Keeper(chain, blocks, secret);
  const key = "0".repeat(64);
  const locked = { key, version: 1, before: null, owner: keeper.publicKey };
  const write = async (name: keyof typeof ids, above: string | null, text: string, children: (keyof typeof ids)[] = []) => {
    // The keeper's half, the way it works it out itself.
    const half = new Uint8Array(createHmac("sha256", secret).update(`meridio/v1/half/${ids[name]}/${key}`).digest());
    const file = { id: `${name}-file`, versions: [{ ...(await storeContent(blocks, new Blob([text]))), name: `${name}.txt`, type: "text/plain", at: 1, by: seller }] };
    const contents = { name, kind: "folder" as const, files: [file], folders: children.map((child) => ({ id: ids[child], kind: "folder" as const, name: child, half: toBase64Url(halves[child]) })) };
    const open = toBase64Url(await lockFor(keeper.publicKey, concat(fromHex(ids[name], 32), halves[name])));
    const content = await writeDocument(blocks, { ...locked, folder: ids[name], secret: joinHalves(halves[name], half), contents, ...(name === "shop" && { open, listing: { title: "Notes", about: "", files: 2, bytes: 10 } }) });
    folders.set(ids[name], { content, follows: true, home: above ? { tag: "Inside", values: [fromHex(above, 32)] } : { tag: "Top", values: [seller, random(32)] } });
  };
  await write("elsewhere", null, "somebody else's");
  await write("inside", ids.shop, "chapter two");
  await write("shop", null, "chapter one ".repeat(200_000), ["inside", "elsewhere"]);
  const sent: string[] = [];
  const relayer = { isPayer: () => false, call: async (_: string, method: string) => (sent.push(method), roles.set(agent, Role.Viewer), "tx") };
  const shop = new AgentShop({ network: testnet, chain, blocks, keeper, relayer, secret, publicUrl: "http://localhost" });
  const app = createApp({ network: testnet, limits: new Limits(), webOrigins: [], visitor: () => "test", shop, indexer: { catchUp: async () => undefined } } as unknown as Services);
  return { app, ids, roles, onSale, sent };
}

const header = (value: object) => ({ "payment-signature": Buffer.from(JSON.stringify(value)).toString("base64") });

test("asks for a payment, then hands over the files for it", async () => {
  const { app, ids, roles, onSale, sent } = await world();
  const asked = await app.request(`/x402/${ids.shop}`);
  assert.equal(asked.status, 402);
  const { accepts } = JSON.parse(Buffer.from(asked.headers.get("payment-required")!, "base64").toString()) as { accepts: PaymentRequirements[] };
  assert.deepEqual([accepts[0]!.amount, accepts[0]!.payTo, accepts[0]!.asset], ["20000000", seller, testnet.usdc]);
  assert.equal((await app.request(`/x402/${ids.inside}`)).status, 404);

  const refusedAnswer = await app.request(`/x402/${ids.shop}`, { headers: header(payment({ amount: 1n }, accepts[0])) });
  assert.deepEqual([refusedAnswer.status, sent.length], [402, 0]);

  const bought = await app.request(`/x402/${ids.shop}`, { headers: header(payment({}, accepts[0])) });
  assert.deepEqual([bought.status, sent], [200, ["buy_x402"]]);
  const { files, until } = (await bought.json()) as { until: number; files: { name: string; url: string; size: number; sha256: string }[] };
  assert.equal(until, 1_900_000_000);
  // What was only listed here, but belongs to somebody else's folder, stays closed.
  assert.deepEqual(files.map(({ name }) => name), ["shop.txt", "inside/inside.txt"]);

  for (const { url, size, sha256 } of files) {
    const body = new Uint8Array(await (await app.request(url)).arrayBuffer());
    assert.deepEqual([body.length, createHash("sha256").update(body).digest("hex")], [size, sha256]);
  }
  // Ending the sale takes nothing from a buyer. Without the right pass, or once access ended, the address is closed.
  onSale.now = false;
  const url = files[0]!.url;
  assert.equal((await app.request(`/x402/${ids.shop}`)).status, 404);
  assert.equal((await app.request(url)).status, 200);
  assert.equal((await app.request(url.replace(/pass=.{4}/, "pass=AAAA"))).status, 403);
  assert.equal((await app.request(url.replace(agent, Keypair.random().publicKey()))).status, 403);
  roles.delete(agent);
  assert.equal((await app.request(url)).status, 403);
});
