import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Bytes, concat, dealCalls, fromWire, passkeySignature, permit, random, sha256, testnet, toBase64Url } from "@meridio/core";
import { StrKey, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { HTTPException } from "hono/http-exception";
import { DealKeeper } from "../src/deals.ts";
import { DealStore } from "../src/dealStore.ts";
import { Signals } from "../src/signals.ts";
import { openDatabase } from "../src/store.ts";

const ROOM = "ab".repeat(32);
const now = () => Math.floor(Date.now() / 1000);
const account = () => StrKey.encodeContract(Buffer.from(random(32)) as never);
const der = concat(Uint8Array.of(0x30, 6, 2, 1, 1, 2, 1, 1));
const sign = async () => passkeySignature(random(37), random(10), der);

/** A keeper beside a pretend Stellar that holds one signed deal with a stage of 20. */
async function setup() {
  const [maker, client] = [account(), account()];
  const store = new DealStore(openDatabase(mkdtempSync(join(tmpdir(), "meridio-test-"))), random(32));
  const deal = { room: ROOM, agreement: random(64), terms: { deposit: "5", stages: ["20"], lasts: 100, review: 10, maker, signBy: now() + 100 } };
  const terms = await fromWire(deal.terms, deal.agreement, testnet);
  const calls: { method: string; args: unknown[] }[] = [];
  const chain = { client, ends_at: BigInt(now() + 100), held: 20n, paid: 0, step: ["Working"] as [string, object?], terms: { maker } };
  const stellar = {
    read: async () => chain,
    call: async (method: string, args: xdr.ScVal[]) => {
      calls.push({ method, args: args.map((a) => scValToNative(a) as unknown) });
      chain.held = 0n;
      return "tx";
    },
  };
  const keeper = new DealKeeper({ stellar, accounts: { balance: async () => 1000n }, dealStore: store, signals: new Signals(), network: testnet });
  keeper.offer({ ...deal, auth: await permit(testnet, { address: maker, sign }, dealCalls.offer(testnet, terms), 100) });
  const deliver = async (reviewEnds: number) => {
    const [envelope, half]: Bytes[] = [random(40), random(32)];
    await store.addDelivery(ROOM, 0, envelope!, half!, "blob");
    chain.step = ["Review", { content: await sha256(envelope!), review_ends: BigInt(reviewEnds) }];
    return half!;
  };
  const sweep = async () => {
    store.checkAt(ROOM, 0);
    await keeper.sweep();
  };
  return { keeper, store, chain, calls, deliver, sweep, client, maker };
}

test("a key stays secret until its delivery is paid for", async () => {
  const { keeper, chain, deliver } = await setup();
  const half = await deliver(now() + 50);
  assert.equal((await keeper.view(ROOM)).deliveries[0]?.half, undefined);
  chain.paid = 1;
  assert.equal((await keeper.view(ROOM)).deliveries[0]?.half, toBase64Url(half));
});

test("silence releases the delivery, but never early", async () => {
  const { calls, deliver, sweep } = await setup();
  await deliver(now() + 50);
  await sweep();
  assert.equal(calls.length, 0);
  const late = await setup();
  const half = await late.deliver(now() - 1);
  await late.sweep();
  assert.deepEqual(late.calls.map((c) => c.method), ["release"]);
  assert.deepEqual(new Uint8Array(late.calls[0]!.args[1] as Uint8Array), half);
});

test("a late deal refunds the client, once", async () => {
  const { chain, calls, sweep } = await setup();
  await sweep();
  assert.equal(calls.length, 0);
  chain.ends_at = BigInt(now() - 1);
  await sweep();
  await sweep();
  assert.deepEqual(calls.map((c) => c.method), ["refund"]);
});

test("a delivery whose key was lost is refunded after the extra time, not released", async () => {
  const { chain, calls, sweep } = await setup();
  chain.ends_at = BigInt(now() - 1);
  chain.step = ["Review", { content: random(32), review_ends: BigInt(now() - 1) }];
  await sweep();
  assert.equal(calls.length, 0);
  chain.step = ["Review", { content: random(32), review_ends: BigInt(now() - 3 * 86_400 - 1) }];
  await sweep();
  assert.deepEqual(calls.map((c) => c.method), ["refund"]);
});

test("the maker can't accept their own work", async () => {
  const { keeper, calls, deliver, maker } = await setup();
  await deliver(now() + 50);
  const auth = await permit(testnet, { address: maker, sign }, dealCalls.accept(testnet, random(32), random(32)), 100);
  await assert.rejects(keeper.accept(ROOM, auth), (e) => e instanceof HTTPException && e.status === 400);
  assert.equal(calls.length, 0);
});
