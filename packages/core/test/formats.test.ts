import assert from "node:assert/strict";
import { test } from "node:test";
import { accountAddress, formatAmount, fromCid, fromHex, isName, parseAmount, random, RemoteBlocks, sha256, testnet, toCid, toHex, utf8 } from "../src/index.ts";
import { fold, matches } from "../src/history.ts";
import { Keypair, nativeToScVal, StrKey } from "@stellar/stellar-sdk";

test("the same passkey finds its account only on the original drive and deployer", () => {
  const salt = random(32);
  const original = accountAddress(testnet, salt);
  assert.equal(accountAddress({ ...testnet }, salt.slice()), original);
  assert.notEqual(accountAddress({ ...testnet, drive: StrKey.encodeContract(random(32)) }, salt), original);
  assert.notEqual(accountAddress({ ...testnet, deployer: Keypair.random().publicKey() }, salt), original);
});

test("a block's hash is its IPFS address, and back", async () => {
  // What `ipfs add --cid-version 1 --raw-leaves` prints for the same five bytes.
  assert.equal(toCid(await sha256(utf8("hello"))), "bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq");
  const hash = random(32);
  assert.deepEqual(fromCid(toCid(hash)), hash);
  assert.throws(() => fromCid("bafkreinotreal"));
});

test("a block that was changed on the way is refused, and the next place is tried", async (t) => {
  const block = utf8("the real block");
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    asked.push(new URL(url).host);
    return new Response(url.includes("honest") ? block : utf8("something else"));
  });
  const hash = await sha256(block);
  assert.deepEqual(await new RemoteBlocks("https://liar.test", ["https://honest.test"]).get(hash), block);
  assert.deepEqual(asked, ["liar.test", "honest.test"]);
  await assert.rejects(new RemoteBlocks("https://liar.test", []).get(hash), /Nobody has the block/);
});

test("a history with an entry changed, missing or out of order doesn't match", async () => {
  const entries = ["made", "shared", "removed"].map((text) => nativeToScVal(text));
  let history = new Uint8Array(32);
  for (const entry of entries) history = await fold(history, entry.toXDR());
  const [a, b, c] = entries.map((entry) => entry.toXDR("base64")) as [string, string, string];
  assert.equal(await matches([a, b, c], { entries: 3, history }), true);
  for (const wrong of [[a, b], [b, a, c], [a, c, c]]) assert.equal(await matches(wrong, { entries: 3, history }), false);
});

test("amounts survive being written and read", () => {
  assert.equal(formatAmount(12_345_500_000n), "1,234.55");
  for (const amount of [0n, 1n, 10_000_000n, 99_999_999_999n]) assert.equal(parseAmount(formatAmount(amount)), amount);
  for (const bad of ["", "-1", "1.00000001", "abc", "1e5", "2,50", "1,,000", "1.2,3"]) assert.equal(parseAmount(bad), undefined);
});

test("names follow the same rule as the contract", () => {
  for (const good of ["ana", "ana-2", "x1y"]) assert.equal(isName(good), true);
  for (const bad of ["an", "Ana", "-ana", "ana-", "a--b", "a b", "x".repeat(25)]) assert.equal(isName(bad), false);
});

test("hex that isn't exactly the right length is refused", () => {
  assert.deepEqual(fromHex(toHex(Uint8Array.of(0, 255)), 2), Uint8Array.of(0, 255));
  for (const bad of ["00", "0011zz", "001122"]) assert.throws(() => fromHex(bad, 2));
});
