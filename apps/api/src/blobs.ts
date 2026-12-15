import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, mkdirSync } from "node:fs";
import { readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export class TooLarge extends Error {}

/** Where locked files live. A Swarm version only needs these four methods. */
export interface Blobs {
  put(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<string>;
  get(id: string): Promise<{ size: number; body: ReadableStream<Uint8Array> } | undefined>;
  remove(id: string): Promise<void>;
  olderThan(ms: number): Promise<string[]>;
}

const ID = /^[0-9a-f-]{36}$/;

export class DiskBlobs implements Blobs {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, "blobs");
    mkdirSync(this.dir, { recursive: true });
  }

  async put(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<string> {
    const id = randomUUID();
    const partial = join(this.dir, `${id}.part`);
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _, next) {
        size += chunk.length;
        next(size > maxBytes ? new TooLarge() : null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(body as never), limit, createWriteStream(partial));
      await rename(partial, join(this.dir, id));
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    return id;
  }

  async get(id: string) {
    if (!ID.test(id)) return undefined;
    const path = join(this.dir, id);
    const info = await stat(path).catch(() => undefined);
    if (!info) return undefined;
    return { size: info.size, body: Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array> };
  }

  async remove(id: string): Promise<void> {
    await rm(join(this.dir, id), { force: true });
  }

  async olderThan(ms: number): Promise<string[]> {
    const before = Date.now() - ms;
    const names = await readdir(this.dir);
    const ages = await Promise.all(names.map((name) => stat(join(this.dir, name)).catch(() => undefined)));
    return names.filter((_, i) => (ages[i]?.mtimeMs ?? Infinity) < before);
  }
}
