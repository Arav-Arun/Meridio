import assert from "node:assert/strict";
import { test } from "node:test";
import { testnet } from "@meridio/core";
import { createApp, type Services } from "../src/app.ts";
import { Limits } from "../src/limits.ts";

test("live updates cap concurrent connections and release capacity on disconnect", async () => {
  let listeners = 0;
  const app = createApp({
    network: testnet,
    limits: new Limits(),
    webOrigins: [],
    visitor: () => "test",
    indexer: {
      onChange() {
        listeners++;
        return () => { listeners--; };
      },
    },
  } as unknown as Services);
  assert.equal((await app.request("/live?account=invalid")).status, 400);
  const clients: ReadableStream<Uint8Array>[] = [];
  try {
    for (let i = 0; i < 12; i++) {
      const response = await app.request("/live");
      assert.equal(response.status, 200);
      clients.push(response.body!);
      const reader = response.body!.getReader();
      await reader.read();
      reader.releaseLock();
    }
    assert.equal(listeners, 12);
    assert.equal((await app.request("/live")).status, 429);
    await clients[0]!.cancel();
    assert.equal(listeners, 11);
    const next = await app.request("/live");
    assert.equal(next.status, 200);
    clients.push(next.body!);
  } finally {
    await Promise.all(clients.map((client) => client.cancel()));
  }
  assert.equal(listeners, 0);
});
