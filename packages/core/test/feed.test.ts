import assert from "node:assert/strict";
import { test } from "node:test";
import { Feed } from "../src/client/feed.ts";
import type { Context } from "../src/client/session.ts";

test("a delayed share feed response cannot write the previous account's list into another account", async () => {
  const values = new Map<string, Uint8Array>();
  const started = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<void>();
  const ctx = {
    session: { account: "ana" },
    chain: { network: { drive: "test" } },
    store: {
      get: async (key: string) => values.get(key) ?? null,
      set: async (key: string, value: Uint8Array) => void values.set(key, value),
      delete: async (key: string) => void values.delete(key),
    },
    api: {
      shares: async (after: number) => {
        if (after === 0) return { rows: [{ folder: "old-folder", who: "ana" }], next: 1 };
        if (after === 1) {
          started.resolve();
          await reply.promise;
          return { rows: [], next: 2 };
        }
        return { rows: [], next: after };
      },
    },
  };
  const feed = new Feed(ctx as unknown as Context);
  const pending = feed.update();
  await started.promise;
  await feed.forget();
  ctx.session = { account: "rahul" };
  reply.resolve();
  await pending;
  assert.deepEqual(await feed.folders(), []);
  assert.equal(values.size, 0);
});
