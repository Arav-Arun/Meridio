import { StrKey } from "@stellar/stellar-sdk";
import { type Bytes, concat, fromHex, sha256, toHex, utf8 } from "./bytes.ts";
import type { Owner, Proof } from "./generated/account.ts";

// Mirrors contracts/account/src/owner.rs, which rebuilds each message and checks who signed it.

/** What a wallet shows. `says` is for the person, and the last line ties the signature to one request. */
export const walletMessage = (says: string, payload: Bytes): string => `Meridio\n\n${says}\n\nStellar request: ${toHex(payload)}`;

export function ethereumProof(says: string, answer: string): Proof {
  const bytes = fromHex(answer.replace(/^0x/, "").toLowerCase(), 65);
  const v = bytes[64]!;
  // Some hardware wallets count from 0 instead of 27.
  return { tag: "Ethereum", values: [{ signature: bytes.slice(0, 64), summary: utf8(says), v: v < 27 ? v + 27 : v }] };
}

export const stellarProof = (says: string, signature: Bytes): Proof => ({
  tag: "Stellar",
  values: [{ signature, summary: utf8(says), v: 0 }],
});

const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** Packs a browser's passkey answer. */
export function passkeyProof(authenticatorData: Bytes, clientDataJson: Bytes, der: Bytes): Proof {
  const rAt = 4;
  const rEnd = rAt + der[3]!;
  const r = toNumber(der.subarray(rAt, rEnd));
  const s = toNumber(der.subarray(rEnd + 2));
  // Two values of `s` are always valid. Stellar accepts only the smaller, so a signature can't be changed in transit.
  const low = s > P256_ORDER / 2n ? P256_ORDER - s : s;
  const signature = concat(toBytes(r), toBytes(low));
  return { tag: "Passkey", values: [{ authenticator_data: authenticatorData, client_data_json: clientDataJson, signature }] };
}

const toNumber = (bytes: Uint8Array): bigint => bytes.reduce((n, byte) => (n << 8n) | BigInt(byte), 0n);
const toBytes = (n: bigint): Bytes => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * (31 - i))) & 255n));

/** A wallet always leads to the same account. A passkey carries its own random number instead. */
export const walletSalt = (owner: Owner): Promise<Bytes> => sha256(concat(utf8(`Meridio account for ${owner.tag} `), owner.values[0]));

/** The owner that a Stellar wallet's address stands for. */
export const stellarOwner = (address: string): Owner => ({ tag: "Stellar", values: [new Uint8Array(StrKey.decodeEd25519PublicKey(address))] });
