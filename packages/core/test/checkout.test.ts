import assert from "node:assert/strict";
import { test } from "node:test";
import { offerFor, payoutsFor } from "../src/client/offers.ts";
import { needsBuyerAccess } from "../src/client/sharing.ts";
import type { ActivityEntry } from "../src/client/activity.ts";
import { buy } from "../src/client/received.ts";
import { Receipts } from "../src/client/receipts.ts";
import type { Context } from "../src/client/session.ts";
import { Role } from "../src/generated/drive.ts";
import { testnet } from "../src/networks.ts";

const seller = { account: testnet.directory, name: "seller" };
const terms = { price: 20_000_000n, token: testnet.usdc, days: 30, payees: [{ to: seller.account, share: 10_000 }] };
const quote = {
  ...terms, payouts: [{ to: seller.account, amount: terms.price }], id: "ab".repeat(32), content: "00".repeat(32), seller,
  listing: { title: "Final files", about: "", files: 1, bytes: 30 }, mine: false, forAgents: true,
};
const key = { sign: async () => assert.fail("Unexpected signature") };

function checkout(offer = terms) {
  const view = { owner: seller.account, folder: { content: new Uint8Array(32) }, access: { role: Role.None as Role } };
  let payments = 0;
  const ctx = {
    session: { account: testnet.drive },
    chain: {
      network: testnet,
      drive: async (method: string) => method === "view" ? view : { offer: [offer] },
      balance: async () => terms.price * 5n,
    },
    receipts: new Receipts(),
    actors: new Map(),
    sendAsOwner: async () => {
      payments++;
      view.access.role = Role.Viewer;
      return "confirmed";
    },
  } as unknown as Context;
  return { ctx, view, payments: () => payments };
}

test("a previously opened checkout cannot charge again after payment", async () => {
  const { ctx, payments } = checkout();
  assert.equal(await buy(ctx, key, quote), "confirmed");
  await assert.rejects(buy(ctx, key, quote), { code: "already-open" });
  assert.equal(payments(), 1);
});

test("a change of seller or folder contents requires a fresh quote even at the same price", async () => {
  const { ctx, view, payments } = checkout();
  view.owner = testnet.xlm;
  await assert.rejects(buy(ctx, key, quote), { code: "stale" });
  view.owner = seller.account;
  view.folder.content[0] = 1;
  await assert.rejects(buy(ctx, key, quote), { code: "stale" });
  assert.equal(payments(), 0);
});

test("changing who receives payment invalidates an otherwise identical checkout", async () => {
  const { ctx, payments } = checkout({ ...terms, payees: [
    { to: testnet.xlm, share: 2500 }, { to: seller.account, share: 7500 },
  ] });
  await assert.rejects(buy(ctx, key, quote), { code: "stale" });
  assert.equal(payments(), 0);
});

test("changing collaborator amounts invalidates a quote with the same recipients", async () => {
  const { ctx, payments } = checkout({ ...terms, payees: [
    { to: testnet.xlm, share: 5000 }, { to: seller.account, share: 5000 },
  ] });
  const payouts = [{ to: testnet.xlm, amount: 5_000_000n }, { to: seller.account, amount: 15_000_000n }];
  await assert.rejects(buy(ctx, key, { ...quote, payouts }), { code: "stale" });
  assert.equal(payments(), 0);
});

test("payouts match the contract for rounding and zero-value transfers", () => {
  const payees = [{ to: "a", share: 3333 }, { to: "b", share: 3333 }, { to: "seller", share: 3334 }];
  assert.deepEqual(payoutsFor({ price: 101n, payees }), [
    { to: "a", amount: 33n }, { to: "b", amount: 33n }, { to: "seller", amount: 35n },
  ]);
  assert.deepEqual(payoutsFor({ price: 2n, payees }), [{ to: "seller", amount: 2n }]);
});

test("invalid sale terms are rejected before any listing changes", () => {
  const payees = [{ to: "a", percent: 33.33 }, { to: "seller", percent: 66.67 }];
  const sale = { ...quote, payees };
  assert.equal(offerFor(sale).payees[1]!.share, 6667);
  assert.throws(() => offerFor({ ...sale, payees: payees.map((p) => ({ ...p, to: "seller" })) }), { code: "duplicate-payee" });
  for (const changes of [{ price: 1n }, { days: -1 }, { payees: [] }, { payees: payees.slice(0, 1) }]) {
    assert.throws(() => offerFor({ ...sale, ...changes }), { code: "bad-request" });
  }
});

test("cleanup uses the verified ledger time and preserves paid access if indexing is incomplete", () => {
  const entry = { number: 1, by: seller, at: 100, tx: "paid" };
  const end: ActivityEntry = { ...entry, number: 2, at: 200, tx: "end", action: { tag: "OfferEnded", values: undefined } };
  const needsAccess = (until: bigint | null, genuine = true) => needsBuyerAccess({
    genuine, labels: new Map(), entries: [end, { ...entry, action: { tag: "Bought", values: [20n, until] } }],
  });
  assert.equal(needsAccess(201n), true);
  assert.equal(needsAccess(null), true);
  assert.equal(needsAccess(200n), false);
  assert.equal(needsAccess(100n, false), true);
});
