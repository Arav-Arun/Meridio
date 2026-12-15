import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { type Bytes, concat, random, utf8 } from "./bytes.ts";

const NONCE = 12;

/** One secret, many keys. `purpose` keeps them independent of each other. */
export function derive(secret: Uint8Array, purpose: string): Bytes {
  return new Uint8Array(hkdf(sha256, secret, undefined, utf8(`meridio/v1/${purpose}`), 32));
}

export const aesKey = (raw: Bytes, use: KeyUsage): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", raw, "AES-GCM", false, [use]);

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

export interface BoxKeys {
  secret: Bytes;
  public: Bytes;
}

export function boxKeys(secret: Bytes = random(32)): BoxKeys {
  return { secret, public: new Uint8Array(x25519.getPublicKey(secret)) };
}

function boxKey(shared: Uint8Array, from: Uint8Array, to: Uint8Array): Bytes {
  return derive(concat(shared, from, to), "box");
}

/** Locks bytes to one device's public key. The sender's side of the key is thrown away. */
export async function sealTo(to: Uint8Array, plain: Bytes): Promise<Bytes> {
  const once = boxKeys();
  const key = boxKey(x25519.getSharedSecret(once.secret, to), once.public, to);
  return concat(once.public, await seal(key, plain));
}

export async function openFrom(keys: BoxKeys, sealed: Bytes): Promise<Bytes> {
  const from = sealed.slice(0, 32);
  return unseal(boxKey(x25519.getSharedSecret(keys.secret, from), from, keys.public), sealed.slice(32));
}
