import { ed25519 } from "@noble/curves/ed25519.js";
import { p256 } from "@noble/curves/nist.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { Address, StrKey, xdr } from "@stellar/stellar-sdk";
import { type Bytes, concat, fromHex, same, sha256, toBase64Url, toHex, utf8 } from "./bytes.ts";
import type { Owner, PasskeyProof, Signed } from "./generated/account.ts";
import type { Network } from "./networks.ts";

// Mirrors contracts/account/src/owner.rs, which rebuilds each message and checks who signed it.

/** What a wallet shows. `says` is for the person, and the last line ties the signature to one request. */
export const walletMessage = (says: string, payload: Bytes): string => `Meridio\n\n${says}\n\nStellar request: ${toHex(payload)}`;

export function ethereumProof(says: string, answer: string): Signed {
  const bytes = fromHex(answer.replace(/^0x/, "").toLowerCase(), 65);
  const v = bytes[64]!;
  // Some hardware wallets count from 0 instead of 27.
  return { tag: "Message", values: [{ signature: bytes.slice(0, 64), summary: utf8(says), v: v < 27 ? v + 27 : v }] };
}

export const stellarProof = (says: string, signature: Bytes): Signed => ({
  tag: "Message",
  values: [{ signature, summary: utf8(says), v: 0 }],
});

const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** Packs a browser's passkey answer. */
export function passkeyProof(authenticatorData: Bytes, clientDataJson: Bytes, der: Bytes): Signed {
  const rAt = 4;
  const rEnd = rAt + der[3]!;
  const r = toNumber(der.subarray(rAt, rEnd));
  const s = toNumber(der.subarray(rEnd + 2));
  // Two values of `s` are always valid. Stellar accepts only the smaller, so a signature can't be changed in transit.
  const low = s > P256_ORDER / 2n ? P256_ORDER - s : s;
  const signature = concat(toBytes(r), toBytes(low));
  return { tag: "Passkey", values: [{ authenticator_data: authenticatorData, client_data_json: clientDataJson, signature }] };
}

/** Whether this owner signed this request, by the same checks as the contract. A passkey doesn't say who it is. */
export async function signedBy(owner: Owner, signed: Signed, payload: Bytes): Promise<boolean> {
  if (signed.tag === "Passkey") return owner.tag === "Passkey" && byPasskey(owner.values[0], signed.values[0], payload);
  if (owner.tag === "Passkey") return false;
  const [{ signature, summary, v }] = signed.values;
  const text = utf8(walletMessage(new TextDecoder().decode(summary), payload));
  if (owner.tag === "Stellar") return ed25519.verify(signature, await sha256(concat(utf8("Stellar Signed Message:\n"), text)), owner.values[0]);
  if (v !== 27 && v !== 28) return false;
  const digest = keccak_256(concat(utf8(`\x19Ethereum Signed Message:\n${text.length}`), text));
  const key = secp256k1.Signature.fromBytes(signature).addRecoveryBit(v - 27).recoverPublicKey(digest).toBytes(false);
  return same(keccak_256(key.slice(1)).slice(12), owner.values[0]);
}

async function byPasskey(key: Uint8Array, { authenticator_data, client_data_json, signature }: PasskeyProof, payload: Bytes): Promise<boolean> {
  const asked = `{"type":"webauthn.get","challenge":"${toBase64Url(payload)}"`;
  if (!new TextDecoder().decode(client_data_json).startsWith(asked)) return false;
  const message = concat(authenticator_data, await sha256(client_data_json));
  return p256.verify(signature, message, key);
}

/** What a new owner signs to join an account. The account checks it, so nobody can be added without agreeing. */
export const invitation = async (network: Network, account: string, finder: Bytes, lock: Bytes): Promise<Bytes> =>
  sha256(await statement(network, "add_owner", [new Address(account).toScVal(), xdr.ScVal.scvBytes(finder), xdr.ScVal.scvBytes(lock)]));

/** What a finder's own key signs, so that the directory lets nobody else say where it leads. */
export const direction = (network: Network, account: string, lock: Bytes): Promise<Bytes> =>
  statement(network, "way", [new Address(network.directory).toScVal(), new Address(account).toScVal(), xdr.ScVal.scvBytes(lock)]);

/** Written the way our contracts write it. The name and the network keep it from meaning anything elsewhere. */
async function statement(network: Network, name: string, values: xdr.ScVal[]): Promise<Bytes> {
  const { scvSymbol, scvBytes, scvVec } = xdr.ScVal;
  return new Uint8Array(scvVec([scvSymbol(name), scvBytes(await sha256(utf8(network.passphrase))), ...values]).toXDR());
}

const toNumber = (bytes: Uint8Array): bigint => bytes.reduce((n, byte) => (n << 8n) | BigInt(byte), 0n);
const toBytes = (n: bigint): Bytes => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * (31 - i))) & 255n));

/** A wallet always leads to the same account. A passkey carries its own random number instead. */
export const sameOwner = (a: Owner, b: Owner): boolean => a.tag === b.tag && same(a.values[0], b.values[0]);

export const addressBytes = (account: string): Bytes => new Uint8Array(StrKey.decodeContract(account));

/** A wallet's address the way its app writes it. */
export function addressText(owner: Owner): string | null {
  if (owner.tag === "Passkey") return null;
  return owner.tag === "Ethereum" ? `0x${toHex(owner.values[0])}` : StrKey.encodeEd25519PublicKey(owner.values[0]);
}

/** The owner that a Stellar wallet's address stands for. */
export const stellarOwner = (address: string): Owner => ({ tag: "Stellar", values: [new Uint8Array(StrKey.decodeEd25519PublicKey(address))] });
