// What the end-to-end scripts share. They use the same client as the website, against a server that is already running.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { type DeviceStore, Drive, type DriveErrorCode, isDriveError, random } from "@meridio/core";
import { config } from "../src/config.ts";
export { stellar as wallet } from "../../../packages/core/test/signers.ts";

export const { network } = config;
export const API = process.env.API ?? "http://localhost:8788";
export const DAY = 24 * 60 * 60;
export const now = () => Math.floor(Date.now() / 1000);
/** Keeps the names of one run apart from every other run's. */
export const tag = Buffer.from(random(4)).toString("hex");

export function memory(): DeviceStore {
  const kept = new Map<string, Uint8Array>();
  return {
    get: async (key) => kept.get(key) ?? null,
    set: async (key, value) => void kept.set(key, value),
    delete: async (key) => void kept.delete(key),
  };
}

export const connect = (store = memory(), on = network): Drive => Drive.connect({ network: on, apiUrl: API, store });

export async function step<T>(name: string, work: () => Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await work();
  console.log(`✓ ${name} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
  return result;
}

export const refused = (code: DriveErrorCode) => (error: unknown) => isDriveError(error) && error.code === code;
export const text = (content: string, name: string) => ({ name, data: new Blob([content], { type: "text/plain" }) });

/** Takes a person out the way a screen does: from the list of members, where the owner sees who is behind each pass. */
export async function removePerson(drive: Drive, folder: string, { account }: { account: string }): Promise<void> {
  const member = (await drive.accessList(folder)).members.find((one) => one.account === account);
  assert(member, "Nobody like that in the list");
  await drive.unshare(folder, [member]);
}

export async function verifiedHistory(drive: Drive, folder: string) {
  // Transaction confirmation can precede indexing of its event. Give the
  // index time to catch up while requiring a matching ledger hash.
  for (let attempt = 0; attempt < 20; attempt++) {
    const history = await drive.activity(folder);
    if (history.genuine) return history;
    await sleep(1000);
  }
  assert.fail("Indexed history did not match Stellar within 20 seconds");
}
