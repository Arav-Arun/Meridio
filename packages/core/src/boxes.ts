import { x25519 } from "@noble/curves/ed25519.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { type Bytes, concat } from "./bytes.ts";
import { derive, seal, unseal } from "./crypto.ts";

// A box is locked to one person. Each uses two exchanges at once: X25519, which is proven, and ML-KEM-768, which is
// meant to survive quantum computers. Someone who records a box today would have to break both to open it later.

const X = 32;
const KEM = 1184;
const KEM_TEXT = 1088;
export const BOX_KEY_LENGTH = X + KEM;

export interface BoxKeys {
  /** Safe to publish. */
  public: Bytes;
  x: Bytes;
  kem: Bytes;
}

export function boxKeys(secret: Uint8Array): BoxKeys {
  const x = derive(secret, "box/x25519");
  const kem = ml_kem768.keygen(derive(secret, "box/ml-kem", 64));
  return { public: concat(x25519.getPublicKey(x), kem.publicKey), x, kem: new Uint8Array(kem.secretKey) };
}

const boxKey = (first: Uint8Array, second: Uint8Array, once: Uint8Array, text: Uint8Array, to: Uint8Array): Bytes =>
  derive(concat(first, second, once, text, to), "box/key");

export async function lockFor(to: Uint8Array, plain: Bytes): Promise<Bytes> {
  if (to.length !== BOX_KEY_LENGTH) throw new Error("Not a box key");
  const once = x25519.keygen();
  const first = x25519.getSharedSecret(once.secretKey, to.slice(0, X));
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(to.slice(X));
  return concat(once.publicKey, cipherText, await seal(boxKey(first, sharedSecret, once.publicKey, cipherText, to), plain));
}

export async function unlock(keys: BoxKeys, box: Bytes): Promise<Bytes> {
  const once = box.slice(0, X);
  const text = box.slice(X, X + KEM_TEXT);
  const first = x25519.getSharedSecret(keys.x, once);
  const second = ml_kem768.decapsulate(text, keys.kem);
  return unseal(boxKey(first, second, once, text, keys.public), box.slice(X + KEM_TEXT));
}
