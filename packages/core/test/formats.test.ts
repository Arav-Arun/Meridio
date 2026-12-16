import assert from "node:assert/strict";
import { test } from "node:test";
import { accountAddress, formatAmount, fromCid, fromHex, isName, parseAmount, random, RemoteBlocks, sha256, testnet, toCid, toHex, utf8 } from "../src/index.ts";
import { fold, matches } from "../src/history.ts";
import { Keypair, nativeToScVal, StrKey } from "@stellar/stellar-sdk";

test("a passkey's account belongs to one drive, and can't take a wallet's address", () => {
  const passkey = { kind: "Passkey", seed: random(32) } as const;
  const original = accountAddress(testnet, passkey);
  assert.equal(accountAddress({ ...testnet }, { ...passkey, seed: passkey.seed.slice() }), original);
  assert.notEqual(accountAddress(testnet, { ...passkey, kind: "Stellar" }), original, "a passkey can't take a wallet's address");
  assert.notEqual(accountAddress({ ...testnet, drive: StrKey.encodeContract(random(32)) }, passkey), original);
  assert.notEqual(accountAddress({ ...testnet, deployer: Keypair.random().publicKey() }, passkey), original);
});

test("a block's hash is its IPFS address, and back", async () => {
  // What `ipfs add --cid-version 1 --raw-leaves` prints for the same five bytes.
  assert.equal(toCid(await sha256(utf8("hello"))), "bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq");
  const hash = random(32);
  assert.deepEqual(fromCid(toCid(hash)), hash);
  assert.throws(() => fromCid("bafkreinotreal"));
});

test("when our server fails or lies, whoever else has the block is found and checked", async (t) => {
  const block = utf8("the real block");
  const hash = await sha256(block);
  const Providers = [{ Addrs: ["/dns/liar.test/tcp/443/https"] }, { Addrs: ["/ip4/1.2.3.4/tcp/4001", "/dns4/honest.test/https"] }, { Addrs: [] }];
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const { host, pathname, search } = new URL(url);
    asked.push(host);
    if (host === "index.test") return pathname.endsWith(toCid(hash)) ? Response.json({ Providers }) : new Response(null, { status: 404 });
    if (host === "honest.test") assert.equal(`${pathname}${search}`, `/ipfs/${toCid(hash)}?format=raw`);
    return new Response(host === "honest.test" ? block : utf8("something else"));
  });
  const blocks = new RemoteBlocks("https://ours.test", "https://index.test");
  assert.deepEqual(await blocks.get(hash), block);
  assert.deepEqual(asked, ["ours.test", "index.test", "liar.test", "honest.test"]);
  await assert.rejects(blocks.get(random(32)), /Nobody has the block/);
});

test("a history with an entry changed, missing or out of order doesn't match", async () => {
  const entries = ["made", "shared", "removed"].map((text) => nativeToScVal(text));
  const folder = "07".repeat(32);
  let history = fromHex(folder, 32);
  for (const entry of entries) history = await fold(history, entry.toXDR());
  const [a, b, c] = entries.map((entry) => entry.toXDR("base64")) as [string, string, string];
  assert.equal(await matches(folder, [a, b, c], { entries: 3, history }), true);
  assert.equal(await matches("08".repeat(32), [a, b, c], { entries: 3, history }), false);
  for (const wrong of [[a, b], [b, a, c], [a, c, c]]) assert.equal(await matches(folder, wrong, { entries: 3, history }), false);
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
