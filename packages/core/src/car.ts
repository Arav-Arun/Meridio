// The file format that IPFS itself uses to carry blocks around (CARv1), so a backup can be put on any IPFS node.

import { BlockMissing, type Blocks } from "./blocks.ts";
import { type Bytes, concat, same, sha256, toHex, utf8 } from "./bytes.ts";

/** What comes before the hash in the IPFS name of each of our blocks. */
const RAW_SHA256 = Uint8Array.of(0x01, 0x55, 0x12, 0x20);
const CID_LENGTH = RAW_SHA256.length + 32;

/** {"roots": [the first block], "version": 1} in DAG-CBOR. */
const header = (root: Bytes): Bytes =>
  concat(Uint8Array.of(0xa2, 0x65), utf8("roots"), Uint8Array.of(0x81, 0xd8, 0x2a, 0x58, CID_LENGTH + 1, 0), RAW_SHA256, root, Uint8Array.of(0x67), utf8("version"), Uint8Array.of(1));

function varint(value: number): Bytes {
  const bytes: number[] = [];
  for (; value > 0x7f; value >>>= 7) bytes.push((value & 0x7f) | 0x80);
  return Uint8Array.from([...bytes, value]);
}

const section = (...parts: Uint8Array[]): Bytes => concat(varint(parts.reduce((size, part) => size + part.length, 0)), ...parts);

/** Starts a file. `root` is the block to begin reading at. */
export const carStart = (root: Bytes): Bytes => section(header(root));
export const carBlock = (hash: Bytes, block: Bytes): Bytes => section(RAW_SHA256, hash, block);

/** Reads a whole file. Every block is checked against its name, so a damaged or changed one is left out. */
export async function readCar(file: Bytes): Promise<Pick<Blocks, "get"> & { all: Bytes[] }> {
  const kept = new Map<string, Bytes>();
  let at = 0;
  const next = (): Bytes => {
    let length = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = file[at++];
      if (byte === undefined || shift > 28) throw new Error("This isn't a Meridio backup");
      length |= (byte & 0x7f) << shift;
      if (byte < 0x80) break;
    }
    at += length;
    return file.slice(at - length, at);
  };
  next();
  while (at < file.length) {
    const entry = next();
    const [prefix, hash, block] = [entry.slice(0, RAW_SHA256.length), entry.slice(RAW_SHA256.length, CID_LENGTH), entry.slice(CID_LENGTH)];
    if (same(prefix, RAW_SHA256) && same(await sha256(block), hash)) kept.set(toHex(hash), block);
  }
  return {
    all: [...kept.values()],
    async get(hash) {
      const block = kept.get(toHex(hash));
      if (!block) throw new BlockMissing(`The backup doesn't have the block ${toHex(hash)}`);
      return block;
    },
  };
}
