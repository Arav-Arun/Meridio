import { ed25519 } from "@noble/curves/ed25519.js";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { StrKey } from "@stellar/stellar-sdk";
import { type BoxKeys, boxKeys } from "./boxes.ts";
import { type Bytes, concat, utf8 } from "./bytes.ts";
import { derive } from "./crypto.ts";

/** Everything that comes from a person's one secret, which their passkey or wallet can always make again. */
export interface Identity {
  secret: Bytes;
  boxes: BoxKeys;
  /** My drive: the folder that lists all the others. */
  home: { id: Bytes; half: Bytes };
}

export function identityFrom(secret: Bytes): Identity {
  return {
    secret,
    boxes: boxKeys(derive(secret, "identity/boxes")),
    home: { id: derive(secret, "identity/home/id"), half: derive(secret, "identity/home/half") },
  };
}

const GUARD_CONTEXT = utf8("meridio");

/** The second signature on sensitive folders. It is slow to make, so it's only done when asked for. */
export function guardKey(identity: Identity): { public: Bytes; sign(message: Uint8Array): Bytes } {
  const keys = ml_dsa44.keygen(derive(identity.secret, "identity/guard"));
  return {
    public: new Uint8Array(keys.publicKey),
    sign: (message) => new Uint8Array(ml_dsa44.sign(message, keys.secretKey, { context: GUARD_CONTEXT })),
  };
}

/** A key that signs for an account, or stands for whoever holds a link. */
export interface SigningKey {
  secret: Bytes;
  public: Bytes;
  sign(message: Uint8Array): Bytes;
}

export function signingKey(secret: Bytes): SigningKey {
  return { secret, public: new Uint8Array(ed25519.getPublicKey(secret)), sign: (message) => new Uint8Array(ed25519.sign(message, secret)) };
}

/** What a link holds. Its holder looks like any other person to the contract, without needing an account. */
export interface LinkKeys {
  address: string;
  signing: SigningKey;
  boxes: BoxKeys;
  note: Bytes;
}

export function linkKeys(secret: Bytes): LinkKeys {
  const signing = signingKey(derive(secret, "link/signing"));
  return {
    address: StrKey.encodeEd25519PublicKey(signing.public),
    signing,
    boxes: boxKeys(derive(secret, "link/boxes")),
    note: derive(secret, "link/note"),
  };
}

/** What a link's key signs, to prove which box key belongs to it. */
export const linkMessage = (boxes: Uint8Array): Bytes => concat(utf8("Meridio link box key "), boxes);
