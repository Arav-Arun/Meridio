import assert from "node:assert/strict";
import { test } from "node:test";
import { unzipSync } from "fflate";
import { type ZipFile, zipFiles } from "../src/lib/zip.ts";

const file = (words: string, name: string, ...path: string[]): ZipFile => ({ name, path, load: async () => new Blob([words]) });
const open = async (files: ZipFile[]) => unzipSync(new Uint8Array(await (await zipFiles(files)).arrayBuffer()));

test("keeps folders, and names that can't overwrite each other or climb out", async () => {
  const opened = await open([
    file("one", "Notes.txt"),
    file("two", "Notes.txt", "Week 1"),
    file("three", "notes.txt", "Week 1"),
    file("four", "../../evil.txt", "..", "a/b"),
    file("five", "Año nuevo 日本"),
    file("", "año nuevo 日本"),
  ]);
  assert.deepEqual(Object.keys(opened), ["Notes.txt", "Week 1/Notes.txt", "Week 1/notes (1).txt", "_/a_b/__.._evil.txt", "Año nuevo 日本", "año nuevo 日本 (1)"]);
  assert.equal(new TextDecoder().decode(opened["Week 1/notes (1).txt"]), "three");
  assert.equal(opened["año nuevo 日本 (1)"]!.length, 0);
});

test("a file that can't be loaded stops the ZIP instead of leaving a gap", async () => {
  const broken: ZipFile = { name: "Gone.txt", path: [], load: async () => { throw new Error("gone"); } };
  await assert.rejects(open([file("one", "Notes.txt"), broken]), /gone/);
});
