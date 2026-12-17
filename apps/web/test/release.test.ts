import assert from "node:assert/strict";
import { test } from "node:test";
import type { Activity } from "@meridio/core";
import { agentOfferMatches, checkout, purchaseEnd } from "../src/lib/purchase.ts";
import { afterSignIn } from "../src/lib/sign-in.ts";
import { payeeProblem, splitPrice } from "../src/lib/split.ts";

test("concurrent checkout cannot queue another payment while approval is pending", { skip: !globalThis.navigator?.locks }, async () => {
  const opened = Promise.withResolvers<void>();
  const wallet = Promise.withResolvers<string>();
  const first = checkout("buyer", "folder", () => {
    opened.resolve();
    return wallet.promise;
  });
  await opened.promise;
  try {
    await assert.rejects(checkout("buyer", "folder", async () => assert.fail("Second payment")), { code: "checkout-busy" });
    assert.equal(await checkout("buyer", "other", async () => "separate"), "separate");
  } finally {
    wallet.resolve("confirmed");
  }
  assert.equal(await first, "confirmed");
});

test("a receipt only uses the expiry of its verified purchase", () => {
  const price = 20_000_000n;
  const history: Activity = {
    genuine: true, labels: new Map(),
    entries: [
      { number: 2, at: 1797477200, by: { account: "buyer", name: "ana" }, tx: "later", action: { tag: "Bought", values: [price, null] } },
      { number: 1, at: 1797477194, by: { account: "buyer", name: "ana" }, tx: "paid", action: { tag: "Bought", values: [price, 1800069194n] } },
    ],
  };
  assert.equal(purchaseEnd(history, "paid", "buyer", price), 1800069194);
  assert.equal(purchaseEnd(history, "later", "buyer", price), null);
  assert.equal(purchaseEnd(history, "missing", "buyer", price), undefined);
  assert.equal(purchaseEnd(history, "paid", "other", price), undefined);
  assert.equal(purchaseEnd(history, "paid", "buyer", price + 1n), undefined);
  assert.equal(purchaseEnd({ ...history, genuine: false }, "paid", "buyer", price), undefined);
});

test("a buyer comes back to the same sale after signing in", () => {
  const sale = "/buy/" + "a".repeat(64);
  assert.equal(afterSignIn(sale), sale);
  assert.equal(afterSignIn("/shared"), "/shared");
});

test("sign-in never forwards share keys or unknown pages", () => {
  for (const next of [null, "/l#secret", "/settings?secret", "/start", "//example.com", "/buy/short"]) assert.equal(afterSignIn(next), "/drive");
});

test("the seller gets the last units after each collaborator's payment rounds down", () => {
  assert.deepEqual(splitPrice(101n, ["33.33", "33.33"]), { seller: 35n, percent: 33.34 });
  assert.deepEqual(splitPrice(20_000_000n, ["30"]), { seller: 14_000_000n, percent: 70 });
});

test("invalid splits stay editable without creating an invalid payment", () => {
  for (const values of [["."], [""], ["0"], ["10.0001"], ["-7"], ["60", "40"], ["NaN"], ["1e2"]]) {
    assert.equal(splitPrice(20_000_000n, values), null);
  }
  assert.equal(splitPrice(1n, ["25"]), null);
});

test("the seller is already included and collaborators cannot be repeated", () => {
  assert.equal(payeeProblem("ana", ["rahul", "@sam"]), undefined);
  assert.match(payeeProblem("ana", ["@Ana"])!, /own share/);
  assert.match(payeeProblem("ana", ["@Rahul", "rahul"])!, /only once/);
  assert.match(payeeProblem("ana", ["@"])!, /name/);
});

test("only show an agent link when the shop quotes the same purchase", async () => {
  const sale = { price: 20n, token: "USD", days: 7, payouts: [{ to: "seller", amount: 20n }] };
  const quote = (changes: object) => Response.json({ accepts: [
    { scheme: "exact", asset: "USD", amount: "20", payTo: "seller", extra: { days: 7 }, ...changes },
  ] }, { status: 402 });
  assert.equal(await agentOfferMatches(quote({}), sale), true);
  for (const changes of [{ amount: "21" }, { extra: { days: 1 } }, { asset: "XLM" }, { payTo: "other" }]) {
    assert.equal(await agentOfferMatches(quote(changes), sale), false);
  }
  assert.equal(await agentOfferMatches(new Response(null, { status: 404 }), sale), false);
});
