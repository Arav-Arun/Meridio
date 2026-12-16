import assert from "node:assert/strict";
import { test } from "node:test";
import { understand } from "@meridio/assistant";
import { COMMANDS, USE_CASES } from "../src/lib/examples.ts";

test("the assistant understands every sentence on the front page", () => {
  for (const sentence of [...COMMANDS, ...USE_CASES.map(({ say }) => say)]) {
    const [intent] = understand(sentence);
    assert(intent && intent.do !== "find", sentence);
  }
});

test("the use cases end when the front page says they do", () => {
  const now = new Date(2026, 11, 15, 10);
  const days = USE_CASES.map(({ say }) => {
    const [intent] = understand(say, now);
    if (intent?.do === "sell") return intent.days;
    return intent && "until" in intent && intent.until ? Math.round((intent.until * 1000 - now.getTime()) / 86_400_000) : undefined;
  });
  assert.deepEqual(days, [4, 2, 4, 7, 30]);
});
