import type { Blocks } from "./blocks.ts";
import { sha256 } from "@noble/hashes/sha2.js";
import { type Bytes, fromBase64Url, random, toBase64Url } from "./bytes.ts";
import { aesKey } from "./crypto.ts";

/** Files are locked in pieces, so a phone never holds a whole video in memory. */
export const PIECE = 1024 * 1024;
const SMALLEST = 64 * 1024;
const AT_ONCE = 4;

export const MAX_FILE = 256 * PIECE;

/** Where a file's locked pieces are, and how to open them. Kept only inside the folder's encrypted document. */
export interface Content {
  key: string;
  size: number;
  blocks: string[];
  /** SHA-256 of the file itself, for checking a copy against it. */
  sha256: string;
}

/**
 * Rounds a size up so it reveals little about the file (the Padmé scheme). Adds at most 12%, except to tiny files,
 * which all look like 64 KB.
 */
export function paddedSize(size: number): number {
  if (size <= SMALLEST) return SMALLEST;
  const exponent = Math.floor(Math.log2(size));
  const step = 2 ** (exponent - Math.floor(Math.log2(exponent)) - 1);
  return Math.ceil(size / step) * step;
}

/** Each piece is bound to its position, and the last one is marked, so pieces can't be moved, dropped or cut off. */
function nonce(index: number, last: boolean): Bytes {
  const iv = new Uint8Array(12);
  iv[0] = last ? 1 : 0;
  new DataView(iv.buffer).setUint32(8, index);
  return iv;
}

export async function storeContent(blocks: Blocks, file: Blob, onProgress?: (done: number) => void): Promise<Content> {
  const raw = random(32);
  const key = await aesKey(raw, "encrypt");
  const size = paddedSize(file.size);
  const count = Math.ceil(size / PIECE);
  const names = await inOrder(count, onProgress, async (i) => {
    const start = i * PIECE;
    const plain = new Uint8Array(Math.min(PIECE, size - start));
    plain.set(new Uint8Array(await file.slice(start, start + PIECE).arrayBuffer()));
    const locked = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce(i, i === count - 1) }, key, plain);
    return toBase64Url(await blocks.put(new Uint8Array(locked)));
  });
  return { key: toBase64Url(raw), size: file.size, blocks: names, sha256: await fingerprint(file) };
}

export async function loadContent(blocks: Pick<Blocks, "get">, content: Content, type: string, onProgress?: (done: number) => void): Promise<Blob> {
  const openPiece = await pieceOpener(blocks, content);
  const parts = await inOrder(content.blocks.length, onProgress, async (i) => new Blob([await openPiece(i)]));
  return new Blob(parts).slice(0, content.size, type);
}

/** The file one piece at a time, for sending it on without ever holding all of it. */
export async function* readContent(blocks: Pick<Blocks, "get">, content: Content): AsyncGenerator<Bytes, void> {
  const openPiece = await pieceOpener(blocks, content);
  for (let i = 0; i * PIECE < content.size; i++) yield (await openPiece(i)).subarray(0, content.size - i * PIECE);
}

async function pieceOpener(blocks: Pick<Blocks, "get">, { key: raw, blocks: names }: Content): Promise<(index: number) => Promise<Bytes>> {
  const key = await aesKey(fromBase64Url(raw), "decrypt");
  return async (i) => {
    const locked = await blocks.get(fromBase64Url(names[i]!));
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce(i, i === names.length - 1) }, key, locked));
  };
}

/** Reads the file bit by bit, so its size doesn't matter. */
export async function fingerprint(file: Blob): Promise<string> {
  const hash = sha256.create();
  for (let at = 0; at < file.size; at += PIECE) hash.update(new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer()));
  return toBase64Url(hash.digest());
}

/** Works on a few pieces at once and returns the results in order. */
async function inOrder<T>(count: number, onProgress: ((done: number) => void) | undefined, work: (index: number) => Promise<T>): Promise<T[]> {
  const results = new Array<T>(count);
  let next = 0;
  let finished = 0;
  const worker = async () => {
    while (next < count) {
      const index = next++;
      results[index] = await work(index);
      onProgress?.(++finished / count);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, count) }, worker));
  return results;
}
