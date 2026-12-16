import assert from "node:assert/strict";
import { test } from "node:test";
import { ContractRefused, testnet } from "@meridio/core";
import { createApp, type Services } from "../src/app.ts";
import { Limits } from "../src/limits.ts";
import { StorageFull } from "../src/storage.ts";

const ANA = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
const folder = "a".repeat(64);
const app = (services: object) => createApp({ network: testnet, limits: new Limits(), webOrigins: [], visitor: () => "test", ...services } as unknown as Services);
const upload = (to: ReturnType<typeof app>, size: number) => to.request("/blocks", { method: "POST", body: new Uint8Array(size) });

test("says so when the disk is full", async () => {
  const full = app({ blocks: { put: async () => { throw new StorageFull("full"); } } });
  const response = await upload(full, 10);
  assert.equal(response.status, 507);
  assert.deepEqual(await response.json(), { error: "storage-full" });
});

test("one visitor can't fill the disk", async () => {
  const limits = new Limits();
  limits.use("store:test", 512 * 1024 ** 2 - 5, Number.MAX_SAFE_INTEGER, 60_000);
  const shared = app({ limits, blocks: { put: async () => new Uint8Array(32) } });
  assert.equal((await upload(shared, 10)).status, 429);
  assert.equal((await upload(shared, 5)).status, 201);
});

test("tells an ended key apart from a folder's own refusal", async () => {
  const refusing = async (detail: string) => {
    const services = app({ accounts: { create: async () => { throw new ContractRefused(detail); } } });
    const body = JSON.stringify({ kind: "Stellar", key: "0".repeat(64) });
    return (await services.request("/accounts", { method: "POST", body, headers: { "content-type": "application/json" } })).json();
  };
  assert.equal(((await refusing("HostError: Error(Auth, InvalidAction)\n\nEvent log: Error(Contract, #6)")) as { error: string }).error, "key-refused");
  const own = (await refusing("HostError: Error(Contract, #4)\n\nEvent log: Error(Contract, #6)")) as { error: string; code: number };
  assert.deepEqual([own.error, own.code], ["refused", 4]);
});

test("tells everyone the same: which folders changed, and who shared what", async () => {
  let change: ((changed: string[]) => void) | undefined;
  const live = app({ indexer: { onChange: (listener: typeof change) => ((change = listener), () => undefined) } });
  const reader = (await live.request("/live")).body!.getReader();
  await reader.read();
  change!([folder]);
  assert.match(new TextDecoder().decode((await reader.read()).value), new RegExp(`data: ${folder}`));
  await reader.cancel();

  const shares = app({ store: { after: () => [] } });
  assert.equal((await shares.request("/shares?after=-1")).status, 400);
  assert.deepEqual(await (await shares.request("/shares?after=9")).json(), { rows: [], next: 9 });
});

test("puts a pass on Stellar only if it was let into a folder", async () => {
  const passes = (open: boolean) => app({ accounts: { openPass: async () => open } }).request(`/passes/${ANA}`, { method: "POST", body: JSON.stringify({ folder }), headers: { "content-type": "application/json" } });
  assert.deepEqual([(await passes(true)).status, (await passes(false)).status], [201, 403]);
});
