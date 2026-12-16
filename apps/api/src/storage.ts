import { statfs } from "node:fs/promises";
import { join } from "node:path";
import { BlockMissing, type Blocks, type Bytes, sha256, toCid } from "@meridio/core";
import { FsBlockstore } from "blockstore-fs";
import { FsDatastore } from "datastore-fs";
import { createHelia, createHeliaLight } from "helia";
import { CID } from "multiformats/cid";

/** Kept free, so that the index, and folders people already have, go on working when uploads can't. */
const KEEP_FREE = 400 * 1024 ** 2;
/** Folder documents are small. They may use part of what is kept free, because a move or a removal needs them too. */
const SMALL = 64 * 1024;

export class StorageFull extends Error {}

export interface Storage extends Blocks {
  stop(): Promise<void>;
}

/**
 * Our own IPFS node. It keeps what people upload, already encrypted, under its IPFS address. On the network it also
 * tells other nodes what it has, so they can fetch the same blocks by the same names. That takes seconds of computing
 * for each block, more than a small server can spare.
 */
export async function startStorage(dataDir: string, onNetwork: boolean): Promise<Storage> {
  const blockstore = new FsBlockstore(join(dataDir, "blocks"));
  const datastore = new FsDatastore(join(dataDir, "ipfs"));
  const helia = await (onNetwork ? createHelia({ blockstore, datastore }) : createHeliaLight({ blockstore, datastore })).start();
  const cidOf = (hash: Bytes) => CID.parse(toCid(hash));
  return {
    async put(block) {
      const { bavail, bsize } = await statfs(dataDir);
      if (bavail * bsize < (block.length > SMALL ? KEEP_FREE : KEEP_FREE / 4)) throw new StorageFull("Not enough space left");
      const hash = await sha256(block);
      const cid = cidOf(hash);
      await helia.blockstore.put(cid, block);
      // Announcing takes a while and fails when offline. The block is safe here either way.
      if (onNetwork) void helia.routing.provide(cid).catch(() => undefined);
      return hash;
    },
    /** Only looks here. Searching all of IPFS for anyone who asks would make us a free public gateway. */
    async get(hash) {
      const cid = cidOf(hash);
      if (!(await helia.blockstore.has(cid))) throw new BlockMissing(`We don't have the block ${cid}`);
      const parts: Uint8Array[] = [];
      for await (const part of helia.blockstore.get(cid, { offline: true })) parts.push(part);
      return new Uint8Array(Buffer.concat(parts));
    },
    stop: async () => void (await helia.stop()),
  };
}
