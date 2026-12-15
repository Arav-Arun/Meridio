import { type Bytes, concat, sha256, utf8 } from "./bytes.ts";
import { value } from "./xdr.ts";

export interface Sale {
  price: bigint;
  /** Stellar addresses, starting with G or C. */
  seller: string;
  token: string;
}

/** The public rules stored on Stellar. Mirrors `Pass` in contracts/pass/src/lib.rs. */
export interface Rules {
  content: Bytes;
  creator: Bytes;
  endsAt: number;
  lock: Bytes;
  opensLeft: number;
  sale?: Sale;
}

export interface Network {
  passphrase: string;
  contract: string;
  /** The contract that holds deals. */
  deals: string;
  /** The token contract prices are in. */
  token: string;
  /** The code every passkey account runs, named by its fingerprint. */
  accountCode: string;
}

export function encodeRules(rules: Rules): Bytes {
  const { sale } = rules;
  const terms = sale
    ? [
        value.symbol("Sale"),
        value.struct([
          ["price", value.i128(sale.price)],
          ["seller", value.address(sale.seller)],
          ["token", value.address(sale.token)],
        ]),
      ]
    : [value.symbol("Free")];
  return value.struct([
    ["content", value.bytes(rules.content)],
    ["creator", value.bytes(rules.creator)],
    ["ends_at", value.u64(rules.endsAt)],
    ["lock", value.bytes(rules.lock)],
    ["opens_left", value.u32(rules.opensLeft)],
    ["terms", value.list(terms)],
  ]);
}

/** Stellar's fingerprint of a network, so a signature for testnet means nothing on mainnet. */
export const networkId = (network: Network): Promise<Bytes> => sha256(utf8(network.passphrase));

async function start(network: Network, action: string, id: Uint8Array): Promise<Bytes> {
  return concat(utf8(`meridio:${action}:v1`), await networkId(network), value.address(network.contract), id);
}

/** The exact bytes each key signs. Must match contracts/pass/src/message.rs. */
export const messages = {
  create: async (network: Network, id: Uint8Array, rules: Rules) => concat(await start(network, "create", id), encodeRules(rules)),
  open: async (network: Network, id: Uint8Array, reader: Uint8Array) => concat(await start(network, "open", id), reader),
  cancel: (network: Network, id: Uint8Array) => start(network, "cancel", id),
};
