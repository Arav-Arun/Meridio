import { type Bytes, concat, same, sha256 } from "./bytes.ts";
import { DriveError, type DriveErrorCode } from "./client/errors.ts";

// Everything stored is a block of at most about 1 MB, named by its SHA-256. That name is also its address on IPFS, so
// the 32 bytes a contract keeps are enough to find the block anywhere, and to tell whether it was changed.

export const MAX_BLOCK = 1024 * 1024 + 1024;

/** Where blocks are kept. Nothing that comes back is trusted before its name is checked. */
export interface Blocks {
  put(block: Bytes): Promise<Bytes>;
  get(hash: Bytes): Promise<Bytes>;
}

const CID_V1_RAW_SHA256 = Uint8Array.of(0x01, 0x55, 0x12, 0x20);
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** Writes a block's name the way IPFS does. */
export function toCid(hash: Uint8Array): string {
  let text = "b";
  let held = 0;
  let bits = 0;
  for (const byte of concat(CID_V1_RAW_SHA256, hash)) {
    held = ((held << 8) | byte) & 0xfff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += BASE32[(held >> bits) & 31];
    }
  }
  return bits > 0 ? text + BASE32[(held << (5 - bits)) & 31] : text;
}

/** Reads a name written by `toCid`. */
export function fromCid(cid: string): Bytes {
  const bytes: number[] = [];
  let held = 0;
  let bits = 0;
  for (const letter of cid.slice(1)) {
    held = ((held << 5) | BASE32.indexOf(letter)) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((held >> bits) & 0xff);
    }
  }
  const hash = Uint8Array.from(bytes.slice(CID_V1_RAW_SHA256.length));
  if (hash.length !== 32 || toCid(hash) !== cid) throw new Error("Not the address of a raw block");
  return hash;
}

export class BlockMissing extends Error {}

const GATEWAYS = ["https://ipfs.io/ipfs", "https://dweb.link/ipfs"];

/**
 * Keeps blocks with our API, under their IPFS names. If it can't answer, public IPFS gateways are asked too. They have
 * the block only when our server, or anyone else with a copy, shares it on the IPFS network.
 */
export class RemoteBlocks implements Blocks {
  private readonly api: string;
  private readonly gateways: string[];

  constructor(api: string, gateways = GATEWAYS) {
    this.api = api;
    this.gateways = gateways;
  }

  async put(block: Bytes): Promise<Bytes> {
    const hash = await sha256(block);
    const response = await fetch(`${this.api}/blocks`, { method: "POST", body: block }).catch((error: unknown) => {
      throw new DriveError("offline", String(error));
    });
    if (!response.ok) {
      const { error } = (await response.json().catch(() => ({}))) as { error?: DriveErrorCode };
      throw new DriveError(error ?? "unavailable", `Storage answered ${response.status}`);
    }
    return hash;
  }

  async get(hash: Bytes): Promise<Bytes> {
    const cid = toCid(hash);
    for (const place of [`${this.api}/blocks`, ...this.gateways]) {
      const block = await this.try(`${place}/${cid}`, hash);
      if (block) return block;
    }
    throw new BlockMissing(`Nobody has the block ${cid}`);
  }

  private async try(url: string, hash: Bytes): Promise<Bytes | undefined> {
    try {
      const response = await fetch(url, { headers: { accept: "application/vnd.ipld.raw" }, signal: AbortSignal.timeout(30_000) });
      if (!response.ok) return undefined;
      const block = new Uint8Array(await response.arrayBuffer());
      return same(await sha256(block), hash) ? block : undefined;
    } catch {
      return undefined;
    }
  }
}
