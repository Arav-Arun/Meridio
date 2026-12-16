import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Actor, type Blocks, boxKeys, type Bytes, fromBase64Url, lockWays, makePass, openPass, passMessage, random, Role, storeContent, testnet, toBase64Url, toHex, unlock, writeDocument } from "@meridio/core";
import { Account, Address, Keypair, nativeToScVal, Operation, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { Keeper } from "@meridio/keeper";
import { savePurchase } from "../scripts/agent.ts";
import { createApp, type Services } from "../src/app.ts";
import { Limits } from "../src/limits.ts";
import { AgentShop, PaymentRefused, readPayment } from "../src/x402.ts";

const agent = Keypair.random().publicKey();

test("the example agent saves both files when two chapters have the same filename", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "meridio-agent-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const first = await savePurchase(dir, "Chapter 1/Notes.txt", Buffer.from("first"));
  const second = await savePurchase(dir, "Chapter 2/Notes.txt", Buffer.from("second"));
  assert.equal(await readFile(first, "utf8"), "first");
  assert.equal(await readFile(second, "utf8"), "second");
});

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
  const people: [string, { note: Bytes }][] = [];
  const onSale = { now: true };
  const folders = new Map<string, object>();
  const chain = {
    network: testnet,
    drive: async (method: string, { id, who }: { id: Uint8Array; who: string }) => {
      const offer = { token: testnet.usdc, price: 20_000_000n, days: 7, payees: [{ to: seller, share: 10_000 }] };
      if (method === "sharing") return toHex(id) === ids.shop ? { offer: onSale.now ? [offer] : [], people } : { offer: [], people: [] };
      const role = toHex(id) === ids.elsewhere ? Role.None : (roles.get(who) ?? Role.None);
      return { folder: { ...folders.get(toHex(id)), lock: new Uint8Array(32) }, key: new Uint8Array(32), access: { role, until: 1_900_000_000n } };
    },
  } as never;

  const guards = [1, 2, 3].map((n) => new Keeper(testnet, new Uint8Array(32).fill(n), chain));
  const ask = async ({ account, boxes, pass }: Actor, folder: string, key: string) => {
    const proof = toBase64Url(pass!.signing.sign(passMessage(boxes.public)));
    const answers = await Promise.all(guards.map((guard) => guard.release({ who: account, boxes: toBase64Url(boxes.public), proof, folder, key })));
    return { halves: new Map(await Promise.all(answers.map(async ({ box }, i) => [i, await unlock(boxes, fromBase64Url(box!))] as const))) };
  };
  const secret = new Uint8Array(32).fill(7);
  const relayer = { isPayer: () => false, call: async (_: string, method: string) => (sent.push(method), roles.set(agent, Role.Viewer), "tx") };
  const sent: string[] = [];
  const shop = new AgentShop({ network: testnet, reader: { chain, blocks, keepers: { ask } }, relayer, secret, publicUrl: "http://localhost" });

  // Somebody with a pass of their own writes the folders, the way an editor would.
  const editor = openPass(random(32));
  roles.set(editor.address, Role.Editor);
  const owner = boxKeys(random(32)).public;
  const key = "0".repeat(64);
  const write = async (name: keyof typeof ids, text: string, children: (keyof typeof ids)[] = []) => {
    const file = { id: `${name}-file`, versions: [{ ...(await storeContent(blocks, new Blob([text]))), name: `${name}.txt`, type: "text/plain", at: 1, by: seller }] };
    const contents = { name, kind: "folder" as const, files: [file], folders: children.map((child) => ({ id: ids[child], kind: "folder" as const, name: child, half: toBase64Url(halves[child]) })) };
    const locked = random(32);
    const theirs = name === "elsewhere" ? new Map([[0, random(32)], [1, random(32)]]) : (await ask({ account: editor.address, boxes: editor.boxes, pass: editor }, ids[name], key)).halves;
    const ways = await lockWays(locked, halves[name], theirs);
    const listing = { title: "Notes", about: "", files: 2, bytes: 10 };
    folders.set(ids[name], { content: await writeDocument(blocks, { folder: ids[name], key, version: 1, before: null, owner, secret: locked, ways, contents, ...(name === "shop" && { listing }) }) });
  };
  await write("elsewhere", "somebody else's");
  await write("inside", "chapter two");
  await write("shop", "chapter one ".repeat(200_000), ["inside", "elsewhere"]);
  const pass = await makePass(blocks, { to: shop.publicKey, label: "shop", about: { half: toBase64Url(halves.shop), name: "Notes", kind: "folder" }, seenBy: [owner] });
  roles.set(pass.address, Role.Viewer);
  people.push([pass.address, { note: pass.note }]);
  const app = createApp({ network: testnet, limits: new Limits(), webOrigins: [], visitor: () => "test", shop, indexer: { catchUp: async () => undefined } } as unknown as Services);
  return { app, ids, roles, people, onSale, sent };
}

const header = (value: object) => ({ "payment-signature": Buffer.from(JSON.stringify(value)).toString("base64") });

test("asks for a payment, then hands over the files for it", async () => {
  const { app, ids, roles, people, onSale, sent } = await world();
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
  // Once the seller takes the shop's pass away, it can't offer the folder at all.
  onSale.now = true;
  people.length = 0;
  assert.equal((await app.request(`/x402/${ids.shop}`)).status, 404);
});
