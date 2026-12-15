import { ed25519 } from "@noble/curves/ed25519.js";
import { type Bytes, concat, fromBase64Url, random, toBase64Url } from "./bytes.ts";
import { derive } from "./crypto.ts";

const SECRET = 32;

/** A one-time signing key. Its public half names the pass on Stellar. */
export interface Signer {
  public: Bytes;
  sign(message: Uint8Array): Bytes;
}

export function signer(seed: Bytes): Signer {
  return {
    public: new Uint8Array(ed25519.getPublicKey(seed)),
    sign: (message) => new Uint8Array(ed25519.sign(message, seed)),
  };
}

export interface PassKeys {
  /** The 32 bytes that get handed over. Anyone holding them can try to open the file. */
  secret: Bytes;
  claim: Signer;
  halfA: Bytes;
  aboutKey: Bytes;
}

export function passKeys(secret: Bytes = random(SECRET)): PassKeys {
  if (secret.length !== SECRET) throw new Error("This code isn't a Meridio pass");
  return {
    secret,
    claim: signer(derive(secret, "claim")),
    halfA: derive(secret, "half-a"),
    aboutKey: derive(secret, "about"),
  };
}

/** The key that unlocks the file key. It needs both halves. */
export const joinHalves = (halfA: Bytes, halfB: Bytes): Bytes => derive(concat(halfA, halfB), "joined");

/** The secret sits after `#`, which browsers never send to a server. */
export const passLink = (origin: string, secret: Bytes): string => `${origin}/o#${toBase64Url(secret)}`;

/** Reads a pass from a link, a scanned code or the bare secret. */
export function readPass(text: string): PassKeys {
  const value = text.trim().split("#").pop() ?? "";
  if (!/^[\w-]{43}$/.test(value)) throw new Error("This code isn't a Meridio pass");
  return passKeys(fromBase64Url(value));
}
