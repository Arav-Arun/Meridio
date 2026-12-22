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

/** What comes before the hash in the IPFS name of each of our blocks. */
export const RAW_SHA256 = Uint8Array.of(0x01, 0x55, 0x12, 0x20);
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** Writes a block's name the way IPFS does. */
export function toCid(hash: Uint8Array): string {
  let text = "b";
  let held = 0;
  let bits = 0;
  for (const byte of concat(RAW_SHA256, hash)) {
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
  const hash = Uint8Array.from(bytes.slice(RAW_SHA256.length));
  if (hash.length !== 32 || toCid(hash) !== cid) throw new Error("Not the address of a raw block");
  return hash;
}

export class BlockMissing extends Error {}

/** IPFS's public index of who has which block. */
const INDEX = "https://delegated-ipfs.dev/routing/v1/providers";

/** The public addresses that serve this block, whoever runs them. Nothing here depends on Meridio. */
export async function whoHas(hash: Bytes, index = INDEX): Promise<string[]> {
  const cid = toCid(hash);
  const response = await fetch(`${index}/${cid}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  // It answers 404 when nobody has it.
  if (!response.ok) return [];
  const { Providers } = (await response.json()) as { Providers: { Addrs?: string[] }[] | null };
  const hosts = (Providers ?? []).flatMap(({ Addrs }) => Addrs ?? []).flatMap((address) => /^\/dns[46]?\/([a-z0-9.-]+)(?:\/tcp\/443)?\/(?:https|tls\/http)$/.exec(address)?.[1] ?? []);
  return [...new Set(hosts)].map((host) => `https://${host}/ipfs/${cid}?format=raw`);
}

/** A block from this address, if that's what it really serves. */
export async function fetchBlock(url: string, hash: Bytes): Promise<Bytes | undefined> {
  try {
    const response = await fetch(url, { headers: { accept: "application/vnd.ipld.raw" }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) return undefined;
    const block = new Uint8Array(await response.arrayBuffer());
    return same(await sha256(block), hash) ? block : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Keeps blocks with our API, under their IPFS names. If it can't answer, whoever else has the block is asked, which
 * needs nothing from us. Whatever comes back has to match its name.
 */
export class RemoteBlocks implements Blocks {
  private readonly api: string;
  private readonly index: string;

  constructor(api: string, index = INDEX) {
    this.api = api;
    this.index = index;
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
    const ours = await fetchBlock(`${this.api}/blocks/${cid}`, hash);
    if (ours) return ours;
    for (const url of await whoHas(hash, this.index).catch(() => [])) {
      const block = await fetchBlock(url, hash);
      if (block) return block;
    }
    throw new BlockMissing(`Nobody has the block ${cid}`);
  }
}
