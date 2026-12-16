import assert from "node:assert/strict";
import { test } from "node:test";
import { random, signedBy } from "../src/index.ts";
import { metamask, passkey, stellar } from "./signers.ts";

test("an approval leads back to the one owner who gave it", async () => {
  const all = await Promise.all([passkey(), passkey(), metamask(), metamask(), stellar(), stellar()]);
  const payload = random(32);
  for (const who of all) {
    const signed = await who.sign(payload, "Do something.");
    for (const other of all) assert.equal(await signedBy(other.owner, signed, payload), other === who);
    assert.equal(await signedBy(who.owner, signed, random(32)), false);
  }
});
