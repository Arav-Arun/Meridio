import { type Bytes, fromBase64Url, toBase64Url, utf8 } from "./bytes.ts";
import { seal, unseal } from "./crypto.ts";
import { joinHalves, type PassKeys } from "./pass.ts";

export interface FileInfo {
  name: string;
  size: number;
  type: string;
}

/** What the holder of a pass sees before opening it. */
export interface About {
  files: FileInfo[];
  note?: string;
  from?: string;
  /** A small blurred picture, as a data URL. */
  preview?: string;
}

/** Stored beside the locked file. Stellar keeps its sha256, so nobody can swap it. */
interface Envelope {
  v: 1;
  blob: string;
  about: string;
  key: string;
}

const BLOCK = 512;

/** Locks anything JSON can hold. Trailing spaces are valid JSON, and hide how long the text is. */
export function sealText(key: Bytes, content: unknown): Promise<Bytes> {
  const text = utf8(JSON.stringify(content));
  const padded = new Uint8Array(Math.ceil(text.length / BLOCK) * BLOCK).fill(32);
  padded.set(text);
  return seal(key, padded);
}

export async function openText<T>(key: Bytes, sealed: Bytes): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await unseal(key, sealed))) as T;
}

export async function writeEnvelope(pass: PassKeys, halfB: Bytes, blob: string, fileKey: Bytes, about: About): Promise<Bytes> {
  const envelope: Envelope = {
    v: 1,
    blob,
    about: toBase64Url(await sealText(pass.aboutKey, about)),
    key: toBase64Url(await seal(joinHalves(pass.halfA, halfB), fileKey)),
  };
  return utf8(JSON.stringify(envelope));
}

export interface OpenedEnvelope {
  blob: string;
  about: About;
  fileKey(halfB: Bytes): Promise<Bytes>;
}

export async function readEnvelope(pass: PassKeys, bytes: Bytes): Promise<OpenedEnvelope> {
  const envelope = JSON.parse(new TextDecoder().decode(bytes)) as Envelope;
  if (envelope.v !== 1) throw new Error("This file needs a newer version of Meridio");
  const about = await openText<About>(pass.aboutKey, fromBase64Url(envelope.about));
  return {
    blob: envelope.blob,
    about,
    fileKey: (halfB) => unseal(joinHalves(pass.halfA, halfB), fromBase64Url(envelope.key)),
  };
}
