import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { CarWriter } from "@ipld/car";
import * as dagPb from "@ipld/dag-pb";
import { type Bytes, toCid, toHex } from "@meridio/core";
import { CID } from "multiformats/cid";
import { sha256 } from "multiformats/hashes/sha2";
import type { Storage } from "./storage.ts";

const EVERY_MS = 10 * 60 * 1000;
/** An archive is built in memory, and the hosted server has little. */
const MAX_BYTES = 8 * 1024 ** 2;
const MAX_BLOCKS = 1000;
/** How IPFS marks a list of links as a folder. */
const UNIXFS_FOLDER = Uint8Array.of(0x08, 0x01);

/** Many blocks in one file, under an IPFS folder that lists them. Each block keeps its own address. */
export interface Archive {
  root: CID;
  car: Bytes;
}

/** Somebody who keeps archives without us. */
export interface Host {
  id: string;
  keep(archive: Archive): Promise<unknown>;
}

/**
 * Sends every encrypted block on to people who keep it without us. The hash on Stellar is a block's address, so anybody
 * can fetch it from them if our server is gone. New blocks go out together every few minutes, because each upload has a
 * fee. A list on disk for each host says what it has, so nothing is missed or paid for twice.
 */
export class Copies {
  private readonly storage: Pick<Storage, "get" | "list">;
  private readonly hosts: Host[];
  private readonly dataDir: string;

  constructor(storage: Pick<Storage, "get" | "list">, hosts: Host[], dataDir: string) {
    this.storage = storage;
    this.hosts = hosts;
    this.dataDir = dataDir;
  }

  start(): void {
    const run = async () => {
      // One after the other, because they're all paid from one wallet.
      for (const host of this.hosts) {
        await this.send(host).catch((error: unknown) => console.error(`Couldn't send blocks to host ${host.id}, trying again later`, error));
      }
      setTimeout(run, EVERY_MS).unref();
    };
    void run();
  }

  /** Sends a host what it doesn't have yet, and returns how many blocks that was. */
  async send(host: Host): Promise<number> {
    const list = join(this.dataDir, `copied-${host.id}.txt`);
    const sent = new Set((await readFile(list, "utf8").catch(() => "")).split("\n"));
    const waiting = (await this.storage.list()).filter((hash) => !sent.has(toHex(hash)));
    for (let at = 0; at < waiting.length; ) {
      const blocks = await this.take(waiting.slice(at, at + MAX_BLOCKS));
      await host.keep(await pack(blocks));
      await appendFile(list, blocks.map(({ hash }) => `${toHex(hash)}\n`).join(""));
      at += blocks.length;
    }
    return waiting.length;
  }

  /** As many as fit in one archive. */
  private async take(hashes: Bytes[]): Promise<Block[]> {
    const blocks: Block[] = [];
    let size = 0;
    for (const hash of hashes) {
      const bytes = await this.storage.get(hash);
      if (blocks.length > 0 && size + bytes.length > MAX_BYTES) break;
      blocks.push({ hash, bytes });
      size += bytes.length;
    }
    return blocks;
  }
}

interface Block {
  hash: Bytes;
  bytes: Bytes;
}

async function pack(blocks: Block[]): Promise<Archive> {
  const named = blocks.map(({ hash, bytes }) => ({ cid: CID.parse(toCid(hash)), bytes }));
  const links = named.map(({ cid, bytes }) => dagPb.createLink(cid.toString(), bytes.length, cid));
  const folder = dagPb.encode(dagPb.prepare({ Data: UNIXFS_FOLDER, Links: links }));
  const root = CID.createV1(dagPb.code, await sha256.digest(folder));
  const { writer, out } = CarWriter.create([root]);
  const car = buffer(out);
  for (const block of [{ cid: root, bytes: folder }, ...named]) await writer.put(block);
  await writer.close();
  return { root, car: await car };
}
