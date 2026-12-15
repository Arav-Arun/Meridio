import { type Bytes, concat, random, sha256, toBase64, utf8 } from "./bytes.ts";
import { type Network, networkId } from "./rules.ts";
import { decodeAddress, int, list, rawAddress, value, variable } from "./xdr.ts";

/** A contract call, with the calls it is allowed to make in turn. */
export interface Call {
  contract: string;
  method: string;
  args: Bytes[];
  calls?: Call[];
}

/** Whoever pays: an account and a way to sign for it. */
export interface Payer {
  address: string;
  /** Signs `payload`, the fingerprint of `request`, and returns the signature in the form this account expects. */
  sign(payload: Bytes, request: Bytes): Promise<Bytes>;
}

export interface Payment {
  id: Bytes;
  reader: Bytes;
  passSig: Bytes;
  buyer: string;
  price: bigint;
}

export function transfer(network: Network, from: string, to: string, amount: bigint): Call {
  return { contract: network.token, method: "transfer", args: [value.address(from), value.address(to), value.i128(amount)] };
}

/** Built here from what the buyer saw on screen, so a server can't slip in another price or file. */
export function payment(network: Network, { id, reader, passSig, buyer, price }: Payment): Call {
  return {
    contract: network.contract,
    method: "pay",
    args: [value.bytes(id), value.bytes(reader), value.address(buyer), value.bytes(passSig)],
    calls: [transfer(network, buyer, network.contract, price)],
  };
}

function encodeCall({ contract, method, args, calls = [] }: Call): Bytes {
  const contractCall = int(0, 4);
  return concat(contractCall, rawAddress(contract), variable(utf8(method)), list(args), list(calls.map(encodeCall)));
}

/** Signs a permission for exactly one call, usable once and only until `untilLedger`. */
export async function permit(network: Network, payer: Payer, call: Call, untilLedger: number): Promise<string> {
  const nonce = random(8);
  const until = int(untilLedger, 4);
  const encoded = encodeCall(call);
  const address = rawAddress(payer.address);
  // The form from CAP-71, which signs the address too. Without it, two accounts that share a key could swap signatures.
  const authorizationWithAddress = int(10, 4);
  const request = concat(authorizationWithAddress, await networkId(network), nonce, until, address, encoded);
  const signature = await payer.sign(await sha256(request), request);
  const addressV2 = int(2, 4);
  return toBase64(concat(addressV2, address, nonce, until, signature, encoded));
}

/** Packs a signature from an ordinary Stellar wallet, whose address is its public key. */
export function walletSignature(address: string, signature: Uint8Array): Bytes {
  const signed = value.struct([
    ["public_key", value.bytes(decodeAddress(address))],
    ["signature", value.bytes(signature)],
  ]);
  return value.list([signed]);
}

const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** Packs a browser's passkey answer the way contracts/account reads it. */
export function passkeySignature(authenticatorData: Uint8Array, clientData: Uint8Array, der: Uint8Array): Bytes {
  const rAt = 4;
  const rEnd = rAt + der[3]!;
  const r = toNumber(der.subarray(rAt, rEnd));
  const s = toNumber(der.subarray(rEnd + 2));
  // Two values of `s` are always valid. Stellar accepts only the smaller, so a signature can't be changed in transit.
  const low = s > P256_ORDER / 2n ? P256_ORDER - s : s;
  return value.struct([
    ["authenticator_data", value.bytes(authenticatorData)],
    ["client_data_json", value.bytes(clientData)],
    ["signature", value.bytes(concat(toBytes(r), toBytes(low)))],
  ]);
}

const toNumber = (bytes: Uint8Array): bigint => bytes.reduce((n, byte) => (n << 8n) | BigInt(byte), 0n);
const toBytes = (n: bigint): Bytes => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * (31 - i))) & 255n));
