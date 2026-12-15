import { type Bytes, concat, utf8 } from "./bytes.ts";

// The contract checks signatures over Stellar's own encoding (XDR). Writing the few types we need by hand keeps the
// full Stellar SDK out of the page people open on their phones. test/core.test.ts compares it with the SDK.

export function int(value: number | bigint, bytes: 4 | 8): Bytes {
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer);
  if (bytes === 4) view.setUint32(0, Number(value));
  else view.setBigUint64(0, BigInt.asUintN(64, BigInt(value)));
  return out;
}

export const variable = (b: Uint8Array): Bytes => concat(int(b.length, 4), b, new Uint8Array((4 - (b.length % 4)) % 4));

export const list = (items: Bytes[]): Bytes => concat(int(items.length, 4), ...items);

export const value = {
  u32: (n: number) => concat(int(3, 4), int(n, 4)),
  u64: (n: number) => concat(int(5, 4), int(n, 8)),
  i128: (n: bigint) => concat(int(10, 4), int(n >> 64n, 8), int(n, 8)),
  bytes: (b: Uint8Array) => concat(int(13, 4), variable(b)),
  symbol: (s: string) => concat(int(15, 4), variable(utf8(s))),
  list: (items: Bytes[]) => concat(int(16, 4), int(1, 4), list(items)),
  /** Keys must already be in alphabetical order. */
  struct: (fields: [string, Bytes][]) =>
    concat(int(17, 4), int(1, 4), int(fields.length, 4), ...fields.flatMap(([k, v]) => [value.symbol(k), v])),
  address: (text: string) => concat(int(18, 4), rawAddress(text)),
};

export function rawAddress(text: string): Bytes {
  const key = decodeAddress(text);
  // Accounts carry an extra zero for "ed25519 key"; contracts don't.
  return text.startsWith("G") ? concat(int(0, 4), int(0, 4), key) : concat(int(1, 4), key);
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Returns the 32-byte key inside a Stellar address, after checking its checksum. */
export function decodeAddress(text: string): Bytes {
  const version = { G: 6 << 3, C: 2 << 3 }[text[0] ?? ""];
  const raw = new Uint8Array(35);
  let bits = 0;
  let held = 0;
  let at = 0;
  if (version === undefined || text.length !== 56) throw new Error("Invalid Stellar address");
  for (const char of text) {
    const digit = BASE32.indexOf(char);
    if (digit < 0) throw new Error("Invalid Stellar address");
    held = (held << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      raw[at++] = (held >> bits) & 255;
      held &= (1 << bits) - 1;
    }
  }
  if (raw[0] !== version || crc16(raw.subarray(0, 33)) !== (raw[33]! | (raw[34]! << 8))) {
    throw new Error("Invalid Stellar address");
  }
  return raw.slice(1, 33);
}

function crc16(data: Uint8Array): number {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
