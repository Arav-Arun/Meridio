import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { testnet } from "@meridio/core";
import { rpc } from "@stellar/stellar-sdk";
import { Indexer } from "../src/indexer.ts";
import { IndexStore } from "../src/store.ts";

const OLDEST = 6_000_000;
const LATEST = 6_120_000;
const cursorAt = (ledger: number) => `${String(BigInt(ledger) << 32n).padStart(19, "0")}-0000000000`;

/** Stellar's answers, as its public testnet server gives them. */
async function catchUpFrom(ledger: number, t: { mock: typeof import("node:test").mock }) {
  const dir = mkdtempSync(join(tmpdir(), "meridio-"));
  const store = new IndexStore(dir, testnet.drive);
  store.save([], cursorAt(ledger));
  const asked: unknown[] = [];
  t.mock.method(rpc.Server.prototype, "getHealth", async () => ({ status: "healthy", oldestLedger: OLDEST, latestLedger: LATEST }));
  t.mock.method(rpc.Server.prototype, "getEvents", async ({ cursor, startLedger }: { cursor?: string; startLedger?: number }) => {
    asked.push(cursor ?? startLedger);
    if (cursor && ledger < OLDEST) throw { code: -32600, message: "startLedger must be within the ledger range" };
    if (cursor) throw new Error("Too many requests");
    return { events: [], cursor: cursorAt(LATEST) };
  });
  try {
    await new Indexer(testnet, store).catchUp();
    return { asked, cursor: store.cursor() };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("a server that was away for more than a week reads whatever Stellar still has", async (t) => {
  const { asked, cursor } = await catchUpFrom(OLDEST - 1, t as never);
  assert.deepEqual(asked, [cursorAt(OLDEST - 1), LATEST - (6 * 24 * 60 * 60) / 5]);
  assert.equal(cursor, cursorAt(LATEST));
});

test("any other failure keeps the place, so nothing is skipped", async (t) => {
  await assert.rejects(catchUpFrom(OLDEST + 1, t as never), /Too many requests/);
});
