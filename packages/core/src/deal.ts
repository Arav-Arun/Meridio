import { type Call, transfer } from "./account.ts";
import { type Bytes, sha256, toBase64Url } from "./bytes.ts";
import type { Network } from "./rules.ts";
import { value } from "./xdr.ts";

/** What both sides sign. Mirrors `Terms` in contracts/deal/src/lib.rs. Amounts are in stroops, times in seconds. */
export interface Terms {
  /** sha256 of the sealed agreement. */
  agreement: Bytes;
  deposit: bigint;
  lasts: number;
  maker: string;
  review: number;
  signBy: number;
  stages: bigint[];
  token: string;
}

export function encodeTerms(terms: Terms): Bytes {
  return value.struct([
    ["agreement", value.bytes(terms.agreement)],
    ["deposit", value.i128(terms.deposit)],
    ["lasts", value.u64(terms.lasts)],
    ["maker", value.address(terms.maker)],
    ["review", value.u64(terms.review)],
    ["sign_by", value.u64(terms.signBy)],
    ["stages", value.list(terms.stages.map(value.i128))],
    ["token", value.address(terms.token)],
  ]);
}

/** A deal's name on Stellar is the fingerprint of its terms. */
export const dealId = (terms: Terms): Promise<Bytes> => sha256(encodeTerms(terms));

export const total = ({ deposit, stages }: Pick<Terms, "deposit" | "stages">): bigint => stages.reduce((sum, stage) => sum + stage, deposit);

/** The secret sits after `#`, which browsers never send to a server. */
export const dealLink = (origin: string, secret: Bytes): string => `${origin}/d#${toBase64Url(secret)}`;

/**
 * The exact calls each side signs. They are built here from what was on screen, so a server can't slip in other terms,
 * another price or another file.
 */
export const dealCalls = {
  offer: (network: Network, terms: Terms): Call => ({ contract: network.deals, method: "sign", args: [encodeTerms(terms)] }),

  sign: (network: Network, terms: Terms, client: string): Call => ({
    contract: network.deals,
    method: "sign",
    args: [encodeTerms(terms), value.address(client)],
    calls: [transfer(network, client, network.deals, total(terms))],
  }),

  withdraw: (network: Network, terms: Terms): Call => ({ contract: network.deals, method: "withdraw", args: [encodeTerms(terms)] }),

  deliver: (network: Network, id: Bytes, content: Bytes, lock: Bytes): Call => ({
    contract: network.deals,
    method: "deliver",
    args: [value.bytes(id), value.bytes(content), value.bytes(lock)],
  }),

  accept: (network: Network, id: Bytes, content: Bytes): Call => ({
    contract: network.deals,
    method: "release",
    args: [value.bytes(id), value.bytes(content)],
  }),

  askChanges: (network: Network, id: Bytes, content: Bytes): Call => ({
    contract: network.deals,
    method: "ask_changes",
    args: [value.bytes(id), value.bytes(content)],
  }),

  split: (network: Network, id: Bytes, toMaker: bigint): Call => ({
    contract: network.deals,
    method: "split",
    args: [value.bytes(id), value.i128(toMaker)],
  }),
};
