import assert from "node:assert/strict";
import { test } from "node:test";
import { afterSignIn, otherSignIn } from "../src/lib/sign-in.ts";
import { splitPrice } from "../src/lib/split.ts";

test("a buyer can return to the same offer on their original sign-in domain", () => {
  const next = "/buy/" + "a".repeat(64);
  for (const host of ["meridioapp.xyz", "meridio-kappa.vercel.app"]) {
    const alternate = otherSignIn(host, next)!;
    assert.equal(alternate.protocol, "https:");
    assert.notEqual(alternate.hostname, host);
    assert.equal(afterSignIn(alternate.searchParams.get("next")), next);
  }
  assert.equal(otherSignIn("localhost", next), null);
});

test("sign-in never forwards share keys or unrecognised routes", () => {
  for (const next of ["/l#secret", "/settings?secret", "/start", "//example.com", "/buy/short"]) {
    assert.equal(afterSignIn(next), "/drive");
    assert.equal(otherSignIn("meridioapp.xyz", next)?.searchParams.get("next"), "/drive");
  }
  assert.equal(afterSignIn("/shared"), "/shared");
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
