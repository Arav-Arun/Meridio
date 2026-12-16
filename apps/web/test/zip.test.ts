import assert from "node:assert/strict";
import { test } from "node:test";
import { unzipSync } from "fflate";
import { zipBlob } from "../src/lib/zip.ts";

const text = (words: string) => new Blob([words]).stream() as unknown as AsyncIterable<Uint8Array>;

test("keeps folders, and names that can't overwrite each other or climb out", async () => {
  async function* files() {
    yield { name: "Notes.txt", chunks: text("one") };
    yield { name: "Notes.txt", path: ["Week 1"], chunks: text("two") };
    yield { name: "notes.txt", path: ["Week 1"], chunks: text("three") };
    yield { name: "../../evil.txt", path: ["..", "a/b"], chunks: text("four") };
  }
  const opened = unzipSync(new Uint8Array(await (await zipBlob(files())).arrayBuffer()));
  assert.deepEqual(Object.keys(opened), ["Notes.txt", "Week 1/Notes.txt", "Week 1/notes (1).txt", "_/a_b/__.._evil.txt"]);
  assert.equal(new TextDecoder().decode(opened["Week 1/notes (1).txt"]), "three");
});
