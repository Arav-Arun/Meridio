import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { CarReader } from "@ipld/car";
import * as dagPb from "@ipld/dag-pb";
import { type Bytes, sha256, toCid, utf8 } from "@meridio/core";
import { type Archive, Copies, type Host } from "../src/copies.ts";
import { startStorage } from "../src/storage.ts";

const dir = await mkdtemp(join(tmpdir(), "meridio-"));
const storage = await startStorage(dir, false);
after(async () => {
  await storage.stop();
  await rm(dir, { recursive: true });
});

/** What an IPFS host finds in an archive, after checking every block against its address. */
async function unpack({ car }: Pick<Archive, "car">): Promise<{ root: string; listed: string[]; blocks: Map<string, Bytes> }> {
  const reader = await CarReader.fromBytes(car);
  const [root] = await reader.getRoots();
  const blocks = new Map<string, Bytes>();
  for await (const { cid, bytes } of reader.blocks()) {
    assert.deepEqual(cid.multihash.digest, await sha256(new Uint8Array(bytes)));
    blocks.set(cid.toString(), new Uint8Array(bytes));
  }
  const listed = dagPb.decode(blocks.get(root!.toString())!).Links.map(({ Hash }) => Hash.toString());
  blocks.delete(root!.toString());
  return { root: root!.toString(), listed, blocks };
}

test("every block is sent once under its own address, also after a failure or a restart", async () => {
  const texts = ["one", "two", "three"];
  const names = (await Promise.all(texts.map((text) => storage.put(utf8(text))))).map(toCid);
  const sent: Archive[] = [];
  const host: Host = { id: "1", keep: async (archive) => sent.push(archive) };
  const copies = new Copies(storage, [host], dir);
  await assert.rejects(copies.send({ id: "1", keep: async () => Promise.reject(new Error("offline")) }), /offline/);

  assert.equal(await copies.send(host), 3);
  const { listed, blocks } = await unpack(sent[0]!);
  assert.deepEqual([...blocks.keys()].sort(), [...names].sort());
  assert.deepEqual(listed.sort(), [...names].sort());
  assert.deepEqual(blocks.get(names[0]!), utf8("one"));

  const restarted = new Copies(storage, [host], dir);
  assert.equal(await restarted.send(host), 0);
  const fourth = toCid(await storage.put(utf8("four")));
  assert.equal(await restarted.send(host), 1);
  assert.deepEqual((await unpack(sent[1]!)).listed, [fourth]);
  assert.equal(sent.length, 2);
  assert.equal(await restarted.send({ ...host, id: "2" }), 4, "another host has its own list");
});

test("a large upload is split, and nothing is left out", async () => {
  const blocks = await Promise.all(Array.from({ length: 12 }, (_, i) => new Uint8Array(1024 ** 2).fill(i)).map(async (block) => [toCid(await sha256(block)), block] as const));
  const big = { list: async () => Promise.all(blocks.map(([, block]) => sha256(block))), get: async (hash: Bytes) => new Map(blocks).get(toCid(hash))! };
  const sent: Archive[] = [];
  const own = await mkdtemp(join(dir, "big-"));
  assert.equal(await new Copies(big, [], own).send({ id: "1", keep: async (archive) => sent.push(archive) }), 12);
  assert.equal(sent.length, 2);
  const found = (await Promise.all(sent.map(unpack))).flatMap(({ listed }) => listed);
  assert.deepEqual(found.sort(), blocks.map(([name]) => name).sort());
});
