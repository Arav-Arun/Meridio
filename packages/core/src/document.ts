import { type Blocks, MAX_BLOCK } from "./blocks.ts";
import { type BoxKeys, lockFor, unlock } from "./boxes.ts";
import { type Bytes, concat, fromBase64Url, toBase64Url, utf8 } from "./bytes.ts";
import type { Content } from "./content.ts";
import { derive, seal, unseal } from "./crypto.ts";

// Every change to a folder writes one document and puts its hash on Stellar. Each document names the one before it, so
// a folder's whole past can be walked back from the 32 bytes on chain.

export interface FileVersion extends Content {
  name: string;
  type: string;
  /** Unix time, in seconds. */
  at: number;
  /** The account that added it. */
  by: string;
}

export interface FileRecord {
  id: string;
  /** Oldest first. */
  versions: FileVersion[];
  /** A folder holding only this file, made when the file was first shared by itself. */
  alone?: ChildRecord;
}

export interface ChildRecord {
  id: string;
  kind: FolderKind;
  name: string;
  /** Half A of that folder's key. It opens nothing without Half B, which the keeper guards. */
  half: string;
}

/** A `request` is a folder that somebody was asked to put something into. Its name says what. */
export type FolderKind = "folder" | "team" | "file" | "request";

/** What is in a folder. Only people with access ever see this. */
export interface Contents {
  name: string;
  kind: FolderKind;
  files: FileRecord[];
  folders: ChildRecord[];
}

/** The part of a document that isn't encrypted. */
export interface Envelope {
  v: 1;
  folder: string;
  version: number;
  /** The document before this one, or null for the first. */
  before: string | null;
  /** Which of the folder's keys locks this document. */
  key: string;
  /** The key itself, locked for the owner, who can open the folder even if Meridio is gone. */
  owner: string;
  /** Only on folders open to buyers or to a rule: the folder's id and Half A, locked for the keeper, since nobody is there to share it. */
  open?: string;
  /** What anyone may read about a folder that is for sale. */
  listing?: Listing;
  body: string;
}

export interface Listing {
  title: string;
  about: string;
  files: number;
  bytes: number;
}

/** Both halves are needed. The keeper's half changes with `key` whenever somebody loses access. */
export const joinHalves = (halfA: Uint8Array, halfB: Uint8Array): Bytes => derive(concat(halfA, halfB), "folder");

export interface WriteDocument extends Pick<Envelope, "folder" | "version" | "before" | "key" | "open" | "listing"> {
  secret: Bytes;
  owner: Uint8Array;
  contents: Contents;
}

export async function writeDocument(blocks: Blocks, { secret, owner, contents, ...rest }: WriteDocument): Promise<Bytes> {
  const envelope: Envelope = {
    v: 1,
    ...rest,
    owner: toBase64Url(await lockFor(owner, secret)),
    body: toBase64Url(await seal(secret, await squeeze(utf8(JSON.stringify(contents))))),
  };
  const bytes = utf8(JSON.stringify(envelope));
  if (bytes.length > MAX_BLOCK) throw new Error("This folder has too many files. Move some into another folder.");
  return blocks.put(bytes);
}

export async function readEnvelope(blocks: Pick<Blocks, "get">, hash: Bytes, folder: string): Promise<Envelope> {
  const envelope = JSON.parse(new TextDecoder().decode(await blocks.get(hash))) as Envelope;
  if (envelope.v !== 1 || envelope.folder !== folder) throw new Error("This document belongs to another folder");
  return envelope;
}

export const openAsOwner = (keys: BoxKeys, envelope: Envelope): Promise<Bytes> => unlock(keys, fromBase64Url(envelope.owner));

export async function readContents(envelope: Envelope, secret: Bytes): Promise<Contents> {
  const body = await stretch(await unseal(secret, fromBase64Url(envelope.body)));
  return JSON.parse(new TextDecoder().decode(body)) as Contents;
}

const through = async (bytes: Bytes, stream: ReadableWritablePair<Uint8Array, BufferSource>): Promise<Bytes> =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

const squeeze = (bytes: Bytes) => through(bytes, new CompressionStream("deflate-raw") as ReadableWritablePair<Uint8Array, BufferSource>);
const stretch = (bytes: Bytes) => through(bytes, new DecompressionStream("deflate-raw") as ReadableWritablePair<Uint8Array, BufferSource>);
