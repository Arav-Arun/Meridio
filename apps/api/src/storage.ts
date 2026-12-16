import { mkdir, readdir, statfs } from "node:fs/promises";
import { basename, join } from "node:path";
import { BlockMissing, type Blocks, type Bytes, sha256, toCid } from "@meridio/core";
import { FsBlockstore } from "blockstore-fs";
import { base32upper } from "multiformats/bases/base32";
import { CID } from "multiformats/cid";

/** Kept free, so that the index, and folders people already have, go on working when uploads can't. */
const KEEP_FREE = 400 * 1024 ** 2;
/** Folder documents are small. They may use part of what is kept free, because a move or a removal needs them too. */
const SMALL = 64 * 1024;

export class StorageFull extends Error {}

/** How the block store ends its file names. */
const EXTENSION = ".data";
/** What IPFS writes before a SHA-256, to say which kind of hash it is and how long. */
const HASH_PREFIX = 2;

export interface Storage extends Blocks {
  /** The names of all blocks we have. */
  list(): Promise<Bytes[]>;
}

/** Keeps what people upload, already encrypted, in files named by their IPFS address. */
export async function openStorage(dataDir: string): Promise<Storage> {
  const folder = join(dataDir, "blocks");
  await mkdir(folder, { recursive: true });
  const files = new FsBlockstore(folder);
  await files.open();
  const cidOf = (hash: Bytes) => CID.parse(toCid(hash));
  return {
    async put(block) {
      const { bavail, bsize } = await statfs(dataDir);
      if (bavail * bsize < (block.length > SMALL ? KEEP_FREE : KEEP_FREE / 4)) throw new StorageFull("Not enough space left");
      const hash = await sha256(block);
      await files.put(cidOf(hash), block);
      return hash;
    },
    async get(hash) {
      const cid = cidOf(hash);
      if (!(await files.has(cid))) throw new BlockMissing(`We don't have the block ${cid}`);
      const parts: Uint8Array[] = [];
      for await (const part of files.get(cid)) parts.push(part);
      return new Uint8Array(Buffer.concat(parts));
    },
    async list() {
      const names = await readdir(folder, { recursive: true });
      return names.filter((file) => file.endsWith(EXTENSION)).map((file) => base32upper.decode(basename(file, EXTENSION)).slice(HASH_PREFIX) as Bytes);
    },
  };
}
