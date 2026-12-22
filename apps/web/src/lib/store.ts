import type { DeviceStore } from "@meridio/core";
import { createStore, del, get, set, update } from "idb-keyval";

const KEY = "key";
const NONCE = 12;

/**
 * Keeps secrets in this browser, encrypted with a key that scripts can use but never read. Copying the browser's files
 * is therefore not enough to open anything.
 */
export function createDeviceStore(): DeviceStore {
  const database = createStore("meridio", "kept");
  let key: Promise<CryptoKey> | undefined;

  const loadKey = async (): Promise<CryptoKey> => {
    const known = await get<CryptoKey>(KEY, database);
    if (known) return known;
    const fresh = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    // Multiple tabs may generate candidates at once. A single IndexedDB transaction
    // selects the first key so a later tab cannot replace it.
    let chosen = fresh;
    await update<CryptoKey>(KEY, (installed) => (chosen = installed ?? fresh), database);
    return chosen;
  };
  const deviceKey = () =>
    (key ??= loadKey().catch((error: unknown) => {
      key = undefined; // Tried again next time.
      throw error;
    }));

  return {
    async get(name) {
      const sealed = await get<Uint8Array<ArrayBuffer>>(`value:${name}`, database);
      if (!sealed) return null;
      const iv = sealed.slice(0, NONCE);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await deviceKey(), sealed.slice(NONCE)).catch(() => null);
      return plain && new Uint8Array(plain);
    },
    async set(name, value) {
      const iv = crypto.getRandomValues(new Uint8Array(NONCE));
      const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await deviceKey(), new Uint8Array(value));
      const sealed = new Uint8Array(NONCE + body.byteLength);
      sealed.set(iv);
      sealed.set(new Uint8Array(body), NONCE);
      await set(`value:${name}`, sealed, database);
    },
    delete: (name) => del(`value:${name}`, database),
  };
}
