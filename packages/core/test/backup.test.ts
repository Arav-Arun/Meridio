import assert from "node:assert/strict";
import { test } from "node:test";
import { CarReader } from "@ipld/car";
import { type Blocks, boxKeys, type Bytes, random, rescue, sha256, storeContent, toBase64Url, toCid, toHex, writeDocument } from "../src/index.ts";
import { carBlock, carStart, readCar } from "../src/car.ts";
import { identityFrom } from "../src/identity.ts";

/** A drive with one file at the top and one in a folder, put in a backup the way `backup` does it. */
async function drive(innerOwner?: Bytes) {
  const secret = random(32);
  const { boxes, home } = identityFrom(secret);
  const blocks: [Bytes, Bytes][] = [];
  const store: Blocks = { get: async () => assert.fail(), put: async (block) => (blocks.push([await sha256(block), block]), sha256(block)) };
  const file = async (name: string, text: string) => ({ id: name, versions: [{ ...(await storeContent(store, new Blob([text]))), name, type: "text/plain", at: 1, by: "C" }] });
  const inner = toHex(random(32));
  const common = { before: null, key: "k", owner: boxes.public };
  const write = async (version: number, text: string) =>
    writeDocument(store, { ...common, owner: innerOwner ?? boxes.public, folder: inner, version, secret: random(32), contents: { name: "Work", kind: "folder", files: [await file("Plan.txt", text)], folders: [] } });
  await write(1, "old plan");
  await write(2, "new plan");
  const root = await writeDocument(store, { ...common, folder: toHex(home.id), version: 1, secret: random(32), contents: { name: "My drive", kind: "folder", files: [await file("Hello.txt", "hello")], folders: [{ id: inner, kind: "folder", name: "Work", half: toBase64Url(random(32)) }] } });
  const car = new Uint8Array(await new Blob([carStart(root), ...blocks.map(([hash, block]) => carBlock(hash, block))]).arrayBuffer());
  return { key: toHex(secret), car, root, blocks };
}

test("a backup opens with the recovery key alone, at its newest version", async () => {
  const { key, car } = await drive();
  const { files, folders } = await rescue(car, key);
  const opened = await Promise.all(files.map(async ({ path, name, load }) => [[...path, name].join("/"), await (await load()).text()]));
  assert.deepEqual(opened, [["Hello.txt", "hello"], ["Work/Plan.txt", "new plan"]]);
  assert.deepEqual(folders.map(({ version }) => version), [1, 2]);
});

test("a folder still locked for its last owner doesn't keep the rest shut", async () => {
  const { key, car } = await drive(boxKeys(random(32)).public);
  const { files, locked } = await rescue(car, key);
  assert.deepEqual(files.map(({ name }) => name), ["Hello.txt"]);
  assert.deepEqual(locked, [["Work"]]);
});

test("a backup opens for nobody else, and shows no names", async () => {
  const { car } = await drive();
  await assert.rejects(rescue(car, toHex(boxKeys(random(32)).x)), /doesn't open/);
  assert.equal(new TextDecoder().decode(car).includes("Plan"), false);
  await assert.rejects(rescue(new Uint8Array(100).fill(255), toHex(random(32))), /isn't a Meridio backup/);
});

test("a damaged block is left out instead of trusted", async () => {
  const { car, blocks } = await drive();
  car[car.length - 1]! ^= 1;
  assert.equal((await readCar(car)).all.length, blocks.length - 1);
});

test("IPFS's own reader understands the file", async () => {
  const { car, root, blocks } = await drive();
  const reader = await CarReader.fromBytes(car);
  assert.deepEqual((await reader.getRoots()).map(String), [toCid(root)]);
  const found = [];
  for await (const { cid } of reader.blocks()) found.push(String(cid));
  assert.deepEqual(found, blocks.map(([hash]) => toCid(hash)));
});
