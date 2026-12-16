import assert from "node:assert/strict";
import { test } from "node:test";
import { afterSignIn } from "../src/lib/sign-in.ts";
import { splitPrice } from "../src/lib/split.ts";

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
