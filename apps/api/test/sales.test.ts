import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { random, toHex } from "@meridio/core";
import { Sales } from "../src/sales.ts";
import { openDatabase, Store } from "../src/store.ts";

const MINUTE = 60 * 1000;

/** A pass that someone started paying for a while ago, with `left` until the buyer can have a refund. */
async function interrupted(left: number | undefined, { cancelled = false } = {}) {
  const store = new Store(openDatabase(mkdtempSync(join(tmpdir(), "meridio-test-"))), random(32));
  const id = toHex(random(32));
  const reader = random(32);
  // The pass has already ended, which must not delete the half a buyer has paid for.
  if (!cancelled) await store.add(id, { envelope: random(8), blob: "blob", endsAt: 1 }, random(32));
  store.expectPayment(id, Date.now() - 10 * MINUTE);
  store.removeEnded(Math.floor(Date.now() / 1000));
  const calls: string[] = [];
  const order = left === undefined ? null : { reader, refund_at: BigInt(Math.floor((Date.now() + left) / 1000)) };
  const stellar = {
    read: async () => order,
    call: async (method: string) => {
      calls.push(method);
      return "tx";
    },
  };
  return { store, id, reader, calls, sales: new Sales(stellar, store), open: () => store.openPayments(Date.now()) };
}

test("a payment that was cut off is finished", async () => {
  const w = await interrupted(40 * MINUTE);
  await w.sales.sweep();
  assert.deepEqual(w.calls, ["settle"]);
  assert.deepEqual(w.open(), []);
});

test("close to the refund time, nothing is revealed", async () => {
  const w = await interrupted(2 * MINUTE);
  assert.equal(await w.sales.state(w.id, w.reader), "returning");
  await w.sales.sweep();
  assert.deepEqual(w.calls, []);
  assert.deepEqual(w.open(), [w.id], "it's checked again later");
});

test("the buyer is refunded once the hour is up", async () => {
  const w = await interrupted(-MINUTE);
  await w.sales.sweep();
  assert.deepEqual(w.calls, ["refund"]);
  assert.deepEqual(w.open(), []);
});

test("a cancelled file is refunded, never unlocked", async () => {
  const early = await interrupted(40 * MINUTE, { cancelled: true });
  await early.sales.sweep();
  assert.deepEqual(early.calls, []);
  const late = await interrupted(-MINUTE, { cancelled: true });
  await late.sales.sweep();
  assert.deepEqual(late.calls, ["refund"]);
});

test("a payment that never reached Stellar is forgotten", async () => {
  const w = await interrupted(undefined);
  await w.sales.sweep();
  assert.deepEqual(w.calls, []);
  assert.deepEqual(w.open(), []);
});

test("one device's payment doesn't unlock the file for another", async () => {
  const w = await interrupted(40 * MINUTE);
  assert.equal(await w.sales.state(w.id, w.reader), "paid");
  assert.equal(await w.sales.state(w.id, random(32)), "none");
});
