import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 as hash } from "@noble/hashes/sha2.js";
import { type Bytes, concat, random, utf8 } from "./bytes.ts";

const NONCE = 12;

/** One secret, many keys. `purpose` keeps them independent of each other. */
export function derive(secret: Uint8Array, purpose: string, length = 32): Bytes {
  return new Uint8Array(hkdf(hash, secret, undefined, utf8(`meridio/v1/${purpose}`), length));
}

export const aesKey = (raw: Bytes, use: KeyUsage): Promise<CryptoKey> => crypto.subtle.importKey("raw", raw, "AES-GCM", false, [use]);

export async function seal(key: Bytes, plain: Bytes): Promise<Bytes> {
  const iv = random(NONCE);
  const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(key, "encrypt"), plain);
  return concat(iv, new Uint8Array(body));
}

/** Throws if the key is wrong or a single byte changed. */
export async function unseal(key: Bytes, sealed: Bytes): Promise<Bytes> {
  const iv = sealed.slice(0, NONCE);
  const body = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await aesKey(key, "decrypt"), sealed.slice(NONCE));
  return new Uint8Array(body);
}
