import assert from "node:assert/strict";
import { test } from "node:test";
import { boxKeys, type Bytes, concat, ContractRefused, fromBase64Url, fromHex, type KeyAnswer, type KeyRequest, lockFor, openPass, passMessage, random, Role, sha256, testnet, toBase64Url, toHex, unlock } from "@meridio/core";
import { Keeper } from "../src/keeper.ts";

const folder = toHex(random(32));
const key = toHex(random(32));
const FIRST = "0".repeat(64);
const ACCOUNT = `C${"A".repeat(55)}`;
const rahul = boxKeys(random(32));
const pass = openPass(random(32), rahul);

/** A keeper that sees `role` on Stellar, and Rahul's key in the directory. */
function keeper(role: Role | Error, secret = 7) {
  const drive = async () => {
    if (role instanceof Error) throw role;
    return { access: { role }, folder: { lock: fromHex(FIRST, 32) }, key: fromHex(key, 32) };
  };
  return new Keeper(testnet, new Uint8Array(32).fill(secret), { drive, directory: async () => ({ keys: await sha256(rahul.public) }) } as never);
}

const asAccount: KeyRequest = { who: ACCOUNT, boxes: toBase64Url(rahul.public), folder, key };
const asPass: KeyRequest = { who: pass.address, boxes: toBase64Url(pass.boxes.public), proof: toBase64Url(pass.signing.sign(passMessage(pass.boxes.public))), folder, key };
const opened = async ({ box }: KeyAnswer, keys = rahul) => unlock(keys, fromBase64Url(box!));

test("gives its half to people Stellar lets in, and always the same one", async () => {
  const one = await opened(await keeper(Role.Viewer).release(asAccount));
  assert.equal(one.length, 32);
  assert.deepEqual(one, await opened(await keeper(Role.Viewer).release(asPass), pass.boxes));
  assert.notDeepEqual(one, await opened(await keeper(Role.Viewer).release({ ...asAccount, key: FIRST })));
  assert.notDeepEqual(one, await opened(await keeper(Role.Viewer, 8).release(asAccount)));
});

test("gives nobody a key the folder doesn't use yet, or doesn't use any more", async () => {
  assert.deepEqual(await keeper(Role.Viewer).release({ ...asAccount, key: toHex(random(32)) }), {});
});

test("gives nothing to people Stellar keeps out", async () => {
  assert.deepEqual(await keeper(Role.None).release(asAccount), {});
});

test("locks nothing for a key that isn't theirs", async () => {
  const thief = boxKeys(random(32));
  const boxes = toBase64Url(thief.public);
  assert.deepEqual(await keeper(Role.Viewer).release({ ...asAccount, boxes }), {});
  assert.deepEqual(await keeper(Role.Viewer).release({ ...asPass, boxes }), {});
  assert.deepEqual(await keeper(Role.Viewer).release({ ...asPass, proof: undefined } as never), {});
});

test("before a folder exists, gives only its first key", async () => {
  const missing = keeper(new ContractRefused("HostError: Error(Contract, #1)"));
  assert((await missing.release({ ...asAccount, key: FIRST })).box);
  assert.deepEqual(await missing.release(asAccount), {});
});

test("doesn't mistake a network problem for a missing folder", async () => {
  await assert.rejects(keeper(new Error("down")).release({ ...asAccount, key: FIRST }), /down/);
});

test("adds the owner's half for buyers, but never one copied from another folder", async () => {
  const half = random(32);
  const shop = keeper(Role.Viewer);
  const locked = async (id: Bytes) => toBase64Url(await lockFor(shop.publicKey, concat(id, half)));
  assert.deepEqual((await opened(await shop.release({ ...asAccount, open: await locked(fromHex(folder, 32)) }))).slice(32), half);
  assert.equal((await opened(await shop.release({ ...asAccount, open: await locked(random(32)) }))).length, 32);
});

test("answers over the web, to any website", async () => {
  const web = keeper(Role.Viewer);
  const ask = (init: RequestInit) => web.fetch(new Request("https://keeper.example", init));
  const told = await ask({});
  assert.deepEqual([await told.json(), told.headers.get("access-control-allow-origin")], [{ boxes: toBase64Url(web.publicKey) }, "*"]);
  const answer = await ask({ method: "POST", body: JSON.stringify(asAccount) });
  assert.equal((await opened((await answer.json()) as KeyAnswer)).length, 32);
  for (const body of ["", "{}", "null", JSON.stringify({ ...asAccount, folder: "x" }), "x".repeat(20_000)]) assert.equal((await ask({ method: "POST", body })).status, 400);
  assert.equal((await ask({ method: "DELETE" })).status, 405);
});
