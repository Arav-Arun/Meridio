// What the end-to-end scripts share. They use the same client as the website, against a server that is already running.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { Keypair } from "@stellar/stellar-sdk";
import { type DeviceStore, Drive, type DriveErrorCode, isDriveError, type OwnerKey, random, sha256, stellarProof, walletMessage, walletSalt } from "@meridio/core";
import { config } from "../src/config.ts";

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

export const connect = (store = memory()): Drive => Drive.connect({ network, apiUrl: API, store });

/** Signs the way a Stellar wallet does. */
export async function wallet(): Promise<OwnerKey> {
  const pair = Keypair.random();
  const sign = (text: string) => new Uint8Array(pair.sign(createHash("sha256").update(`Stellar Signed Message:\n${text}`).digest()));
  const owner = { tag: "Stellar" as const, values: [new Uint8Array(pair.rawPublicKey())] as const };
  return {
    owner,
    salt: await walletSalt(owner),
    secret: await sha256(sign("Unlock my Meridio files")),
    sign: async (payload, says) => stellarProof(says, sign(walletMessage(says, payload))),
  };
}

export async function step<T>(name: string, work: () => Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await work();
  console.log(`✓ ${name} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
  return result;
}

export const refused = (code: DriveErrorCode) => (error: unknown) => isDriveError(error) && error.code === code;
export const text = (content: string, name: string) => ({ name, data: new Blob([content], { type: "text/plain" }) });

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
