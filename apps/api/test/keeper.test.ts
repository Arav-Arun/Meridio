import assert from "node:assert/strict";
import { test } from "node:test";
import { type Blocks, boxKeys, type Bytes, concat, ContractRefused, fromHex, lockFor, random, Role, toBase64Url, toHex, unlock, utf8 } from "@meridio/core";
import { Keeper } from "../src/keeper.ts";

const folder = toHex(random(32));
const key = toHex(random(32));
const FIRST = "0".repeat(64);
const rahul = boxKeys(random(32));

/** A keeper that sees `role` on Stellar, and the document `open` was written into. */
function keeper(role: Role | Error, open?: () => string | undefined) {
  const drive = async () => {
    if (role instanceof Error) throw role;
    return { access: { role }, folder: { content: random(32) } };
  };
  const blocks: Pick<Blocks, "get"> = { get: async () => utf8(JSON.stringify({ v: 1, folder, open: open?.() })) };
  return new Keeper({ drive, directory: async () => null } as never, blocks, new Uint8Array(32).fill(7));
}

test("gives its half to people Stellar lets in, and always the same one", async () => {
  const [one, two] = await Promise.all([1, 2].map(async () => unlock(rahul, (await keeper(Role.Viewer).release("C", rahul.public, { folder, key }))!)));
  assert.equal(one!.length, 32);
  assert.deepEqual(one, two);
  const other = await unlock(rahul, (await keeper(Role.Viewer).release("C", rahul.public, { folder, key: FIRST }))!);
  assert.notDeepEqual(one, other);
});

test("gives nothing to people Stellar keeps out", async () => {
  assert.equal(await keeper(Role.None).release("C", rahul.public, { folder, key }), undefined);
});

test("before a folder exists, gives only its first key", async () => {
  const missing = keeper(new ContractRefused("HostError: Error(Contract, #1)"));
  assert(await missing.release("C", rahul.public, { folder, key: FIRST }));
  assert.equal(await missing.release("C", rahul.public, { folder, key }), undefined);
});

test("doesn't mistake a network problem for a missing folder", async () => {
  await assert.rejects(keeper(new Error("down")).release("C", rahul.public, { folder, key: FIRST }), /down/);
});

test("adds the owner's half for buyers, but never one copied from another folder", async () => {
  const half = random(32);
  let open: string | undefined;
  const shop = keeper(Role.Viewer, () => open);
  const locked = async (id: Bytes) => toBase64Url(await lockFor(shop.publicKey, concat(id, half)));
  open = await locked(fromHex(folder, 32));
  const both = await unlock(rahul, (await shop.release("C", rahul.public, { folder, key }))!);
  assert.deepEqual(both.slice(32), half);
  open = await locked(random(32));
  assert.equal((await unlock(rahul, (await shop.release("C", rahul.public, { folder, key }))!)).length, 32);
});
