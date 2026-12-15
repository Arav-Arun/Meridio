import { type Bytes, random } from "./bytes.ts";
import { aesKey } from "./crypto.ts";

/** Files are locked in pieces, so a phone never holds a whole video in memory. */
export const PIECE = 1024 * 1024;
const TAG = 16;
const SMALLEST = 64 * 1024;

export const MAX_BYTES = 100 * PIECE;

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

export const lockedSize = (size: number): number => {
  const padded = paddedSize(size);
  return padded + Math.ceil(padded / PIECE) * TAG;
};

/** Each piece is bound to its position, and the last one is marked, so pieces can't be moved, dropped or cut off. */
function nonce(index: number, last: boolean): Bytes {
  const iv = new Uint8Array(12);
  iv[0] = last ? 1 : 0;
  new DataView(iv.buffer).setUint32(8, index);
  return iv;
}

export interface Locked {
  key: Bytes;
  blob: Blob;
}

export async function lockContent(content: Blob, onProgress?: (done: number) => void): Promise<Locked> {
  const raw = random(32);
  const key = await aesKey(raw, "encrypt");
  const size = paddedSize(content.size);
  const count = Math.ceil(size / PIECE);
  const parts: Blob[] = [];
  for (let i = 0; i < count; i++) {
    const start = i * PIECE;
    const plain = new Uint8Array(Math.min(PIECE, size - start));
    plain.set(new Uint8Array(await content.slice(start, start + PIECE).arrayBuffer()));
    const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce(i, i === count - 1) }, key, plain);
    parts.push(new Blob([body]));
    onProgress?.((i + 1) / count);
  }
  return { key: raw, blob: new Blob(parts) };
}

/** Unlocks pieces as they arrive. `size` is the real size, so the padding is dropped. */
export async function unlockContent(
  locked: ReadableStream<Uint8Array>,
  rawKey: Bytes,
  size: number,
  onProgress?: (done: number) => void,
): Promise<Blob> {
  const key = await aesKey(rawKey, "decrypt");
  const total = paddedSize(size);
  const count = Math.ceil(total / PIECE);
  const parts: Blob[] = [];
  const buffer = new Uint8Array(PIECE + TAG);
  let filled = 0;

  const unlockPiece = async () => {
    const index = parts.length;
    if (index >= count) throw new Error("The file has extra data");
    const iv = nonce(index, index === count - 1);
    parts.push(new Blob([await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, buffer.slice(0, filled))]));
    filled = 0;
    onProgress?.(parts.length / count);
  };

  for await (const chunk of chunks(locked)) {
    for (let at = 0; at < chunk.length; ) {
      const take = Math.min(buffer.length - filled, chunk.length - at);
      buffer.set(chunk.subarray(at, at + take), filled);
      filled += take;
      at += take;
      if (filled === buffer.length) await unlockPiece();
    }
  }
  if (filled > 0) await unlockPiece();
  if (parts.length !== count) throw new Error("The file is incomplete");
  return new Blob(parts).slice(0, size);
}

/** Safari can't loop over a stream directly. */
async function* chunks(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
