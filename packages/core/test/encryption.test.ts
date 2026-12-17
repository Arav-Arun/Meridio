import assert from "node:assert/strict";
import { test } from "node:test";
import { type Blocks, boxKeys, type Bytes, Drive, DriveError, lockFor, random, Role, same, sha256, testnet, toBase64Url, toHex, unlock, utf8 } from "../src/index.ts";
import { A_LINK, makePass } from "../src/client/passes.ts";
import { openLink, type Reader } from "../src/client/visiting.ts";
import { loadContent, paddedSize, PIECE, storeContent } from "../src/content.ts";
import { type Contents, lockWays, openAsOwner, openWays, readContents, readEnvelope, writeDocument } from "../src/document.ts";

function memory(): Blocks & { kept: Map<string, Bytes> } {
  const kept = new Map<string, Bytes>();
  return {
    kept,
    async put(block) {
      const hash = await sha256(block);
      kept.set(toHex(hash), block);
      return hash;
    },
    async get(hash) {
      const block = kept.get(toHex(hash));
      if (!block) throw new Error("No such block");
      return block;
    },
  };
}

test("moving into the same folder or moving an empty selection makes no changes", async () => {
  const drive = Drive.connect({
    network: testnet,
    apiUrl: "https://example.invalid",
    store: { get: async () => null, set: async () => {}, delete: async () => {} },
  });
  drive.onReceipt(() => assert.fail("A no-op move should never start a transaction"));
  await drive.move("work", "work", ["notes"]);
  await drive.move("work", "other", []);
});

test("a box opens only for the person it was locked for", async () => {
  const [rahul, stranger] = [boxKeys(random(32)), boxKeys(random(32))];
  const box = await lockFor(rahul.public, utf8("half a key"));
  assert.deepEqual(await unlock(rahul, box), utf8("half a key"));
  await assert.rejects(unlock(stranger, box));
  // X25519 key, ML-KEM text and the sealed part: changing any of them breaks it.
  for (const at of [0, 500, box.length - 1]) {
    const changed = box.slice();
    changed[at]! ^= 1;
    await assert.rejects(unlock(rahul, changed));
  }
});

test("the same secret always gives the same keys", () => {
  const secret = random(32);
  assert.deepEqual(boxKeys(secret).public, boxKeys(secret).public);
});

test("a file comes back exactly as it was", async () => {
  for (const size of [0, 1, PIECE, 2 * PIECE + 12_345]) {
    const blocks = memory();
    const bytes = new Uint8Array(size).map((_, i) => i * 7);
    const stored = await storeContent(blocks, new Blob([bytes]));
    const back = await loadContent(blocks, stored, "image/png");
    assert.equal(back.type, "image/png");
    assert(same(new Uint8Array(await back.arrayBuffer()), bytes));
  }
});

test("pieces of a file can't be swapped, dropped or cut off", async () => {
  const blocks = memory();
  const stored = await storeContent(blocks, new Blob([new Uint8Array(3 * PIECE)]));
  const [first, second, ...rest] = stored.blocks as [string, string, ...string[]];
  await assert.rejects(loadContent(blocks, { ...stored, blocks: [second, first, ...rest] }, ""));
  await assert.rejects(loadContent(blocks, { ...stored, blocks: [first, second] }, ""));
});

test("storage learns neither the text nor the exact size", async () => {
  const blocks = memory();
  await storeContent(blocks, new Blob(["Dear Ana, we are happy to offer you"]));
  const [block] = [...blocks.kept.values()];
  assert.equal(new TextDecoder().decode(block).includes("Ana"), false);
  assert.equal(block!.length, 64 * 1024 + 16);
  for (const size of [70_000, 1_000_000, 123_456_789]) {
    assert(paddedSize(size) >= size && paddedSize(size) <= size * 1.12);
  }
});

const contents: Contents = { name: "Taxes", kind: "folder", files: [], folders: [{ id: "ab", kind: "folder", name: "2026", half: "x" }] };

test("a folder's document opens with any two keepers and Half A, or with the owner's own key", async () => {
  const blocks = memory();
  const [secret, halfA, one, two, three, owner] = [random(32), random(32), random(32), random(32), random(32), boxKeys(random(32))];
  const ways = await lockWays(secret, halfA, new Map([[0, one], [1, two], [2, three]]));
  const hash = await writeDocument(blocks, { folder: "f1", version: 1, before: null, key: "k1", secret, owner: owner.public, ways, contents });
  const envelope = await readEnvelope(blocks, hash, "f1");
  assert.deepEqual(await readContents(envelope, await openAsOwner(owner, envelope)), contents);
  // Answers come in any order.
  for (const halves of [new Map([[0, one], [1, two]]), new Map([[2, three], [0, one]]), new Map([[2, three], [1, two]])]) {
    assert.deepEqual(await readContents(envelope, await openWays(envelope.ways!, halfA, halves)), contents);
  }
  await assert.rejects(openWays(envelope.ways!, halfA, new Map([[0, one]])));
  await assert.rejects(openWays(envelope.ways!, halfA, new Map([[0, two], [1, one]])));
  await assert.rejects(openWays(envelope.ways!, random(32), new Map([[0, one], [1, two]])));
  // A keeper that gives out something wrong can't keep anybody out while the other two are right.
  assert.deepEqual(await openWays(envelope.ways!, halfA, new Map([[0, random(32)], [1, two], [2, three]])), secret);
});

test("a document can't stand in for another folder, and shows no names", async () => {
  const blocks = memory();
  const hash = await writeDocument(blocks, { folder: "f1", version: 1, before: null, key: "k1", secret: random(32), owner: boxKeys(random(32)).public, contents });
  await assert.rejects(readEnvelope(blocks, hash, "f2"), /another folder/);
  assert.equal(new TextDecoder().decode(await blocks.get(hash)).includes("Taxes"), false);
});

async function sharedFolder() {
  const blocks = memory();
  const id = toHex(random(32));
  const secret = random(32);
  const half = random(32);
  const halves = new Map([[0, random(32)], [1, random(32)]]);
  const ways = await lockWays(secret, half, halves);
  const latest = { ...await storeContent(blocks, new Blob(["Draft"])), name: "Logo.txt", at: 1, by: "ana", type: "text/plain" };
  const pass = await makePass(blocks, { label: A_LINK, about: { name: "Drafts", kind: "folder", half: toBase64Url(half) }, seenBy: [] });
  const content = await writeDocument(blocks, {
    folder: id, version: 1, before: null, key: "k1", secret, owner: boxKeys(random(32)).public, ways,
    contents: { name: "Drafts", kind: "folder", files: [{ id: "file", versions: [latest] }], folders: [{ ...contents.folders[0]!, id: toHex(random(32)) }] },
  });
  const state = { active: true, offline: false };
  const reader = {
    blocks, keepers: { ask: async () => ({ halves }) },
    chain: { drive: async (method: string, args: { id: Bytes }) => {
      if (method === "sharing") return { people: [[pass.address, { note: pass.note }]] };
      const root = toHex(args.id) === id;
      if (!root && state.offline) throw new DriveError("offline");
      return { folder: { content }, access: { role: root && state.active ? Role.Viewer : Role.None, until: null } };
    } } as unknown as Reader["chain"],
  };
  return { state, open: () => openLink(reader, id + "." + toBase64Url(pass.seed)) };
}

test("a file from a previously opened link checks access again on download", async () => {
  const { state, open } = await sharedFolder();
  const { files } = await open();
  assert.equal(files.length, 1);
  assert.equal(await (await files[0]!.load()).text(), "Draft");
  state.active = false;
  await assert.rejects(files[0]!.load(), { code: "no-access" });
});

test("a failed subfolder lookup cannot silently produce an incomplete download", async () => {
  const { state, open } = await sharedFolder();
  state.offline = true;
  await assert.rejects(open(), { code: "offline" });
});
