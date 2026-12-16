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
    const body = JSON.stringify({ salt: "0".repeat(64), kind: "Passkey", key: "0".repeat(130) });
    return (await services.request("/accounts", { method: "POST", body, headers: { "content-type": "application/json" } })).json();
  };
  assert.equal(((await refusing("HostError: Error(Auth, InvalidAction)\n\nEvent log: Error(Contract, #6)")) as { error: string }).error, "key-refused");
  const own = (await refusing("HostError: Error(Contract, #4)\n\nEvent log: Error(Contract, #6)")) as { error: string; code: number };
  assert.deepEqual([own.error, own.code], ["refused", 4]);
});

test("hears at once about a folder it was removed from", async () => {
  let shared = [folder];
  let change: ((changed: string[]) => void) | undefined;
  const live = app({ store: { foldersOf: () => shared }, indexer: { onChange: (listener: typeof change) => ((change = listener), () => undefined) } });
  const response = await live.request(`/live?account=${ANA}`);
  const reader = response.body!.getReader();
  await reader.read();
  shared = [];
  change!([folder]);
  assert.match(new TextDecoder().decode((await reader.read()).value), new RegExp(`data: ${ANA}`));
  change!([folder]);
  const next = await Promise.race([reader.read(), new Promise((resolve) => setTimeout(resolve, 50, "quiet"))]);
  assert.equal(next, "quiet");
  await reader.cancel();
});
