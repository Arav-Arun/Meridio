import assert from "node:assert/strict";
import { test } from "node:test";
import { boxKeys, type Bytes, fromBase64Url, type KeyRequest, Keepers, lockFor, random, toBase64Url } from "../src/index.ts";

const ana = { account: "C", boxes: boxKeys(random(32)) };
const parts = [1, 2, 3].map((n) => new Uint8Array(32).fill(n));
const code = (expected: string) => (error: unknown) => (error as { code: string }).code === expected;

/** Three keepers that do what each is told: give their part, refuse, fail or never answer. */
function keepers(t: { mock: { method(object: object, name: string, replacement: unknown): unknown } }, ...does: ("give" | "refuse" | "fail" | "hang")[]) {
  t.mock.method(globalThis, "fetch", async (url: string, { body }: { body: string }) => {
    const at = Number(url);
    const { boxes } = JSON.parse(body) as KeyRequest;
    if (does[at] === "hang") return new Promise(() => undefined);
    if (does[at] === "fail") return new Response("", { status: 503 });
    return Response.json(does[at] === "give" ? { box: toBase64Url(await lockFor(fromBase64Url(boxes), parts[at] as Bytes)) } : {});
  });
  return new Keepers(["0", "1", "2"]);
}

test("two keepers are enough, whatever the third one does", async (t) => {
  for (const third of ["fail", "refuse", "hang"] as const) {
    const { halves } = await keepers(t, "give", third, "give").ask(ana, "f", "k");
    assert.deepEqual([...halves].sort(([a], [b]) => a - b), [[0, parts[0]], [2, parts[2]]]);
  }
});

test("a save waits for all three", async (t) => {
  const { halves } = await keepers(t, "give", "give", "give").ask(ana, "f", "k", { all: true });
  assert.equal(halves.size, 3);
});

test("tells being kept out apart from keepers that are down", async (t) => {
  await assert.rejects(keepers(t, "refuse", "refuse", "hang").ask(ana, "f", "k"), code("no-access"));
  await assert.rejects(keepers(t, "fail", "give", "fail").ask(ana, "f", "k"), code("unavailable"));
  // One of them can't lock somebody out alone.
  await assert.rejects(keepers(t, "refuse", "give", "fail").ask(ana, "f", "k"), code("unavailable"));
});
