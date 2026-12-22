import { type Blocks, MAX_BLOCK } from "./blocks.ts";
import { type BoxKeys, lockFor, unlock } from "./boxes.ts";
import { type Bytes, concat, fromBase64Url, toBase64Url, utf8 } from "./bytes.ts";
import { DriveError } from "./client/errors.ts";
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
  /** Half A of that folder's key. It opens nothing without the keepers' halves. */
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
  /** The key again, once for every two keepers. Opening one takes Half A and both of their halves. Left out when nobody but the owner ever gets in. */
  ways?: Ways;
  /** Only on folders open to buyers or to a rule: the folder's id and Half A, locked for each keeper in turn, since nobody is there to share it. */
  open?: string[];
  /** What anyone may read about a folder that is for sale. */
  listing?: Listing;
  body: string;
}

/** The name of every folder's first key. Later ones are named by the contract. */
export const FIRST_KEY = "0".repeat(64);

export interface Listing {
  title: string;
  about: string;
  files: number;
  bytes: number;
}

/** The folder's key, locked once for each pair of keepers. */
export type Ways = Record<string, string>;

/** What keepers gave, by their place in the list. */
export type Halves = Map<number, Bytes>;

const wayKey = (halfA: Bytes, one: Bytes, two: Bytes): Bytes => derive(concat(halfA, one, two), "folder/way");

const pairs = (halves: Halves): { name: string; one: Bytes; two: Bytes }[] => {
  const sorted = [...halves].sort(([a], [b]) => a - b);
  return sorted.flatMap(([i, one], at) => sorted.slice(at + 1).map(([j, two]) => ({ name: `${i}+${j}`, one, two })));
};

/** Any two keepers are enough to open the folder, and one alone is worth nothing, to them or to anybody else. */
export const lockWays = async (secret: Bytes, halfA: Bytes, halves: Halves): Promise<Ways> =>
  Object.fromEntries(await Promise.all(pairs(halves).map(async ({ name, one, two }) => [name, toBase64Url(await seal(wayKey(halfA, one, two), secret))] as const)));

export async function openWays(ways: Ways, halfA: Bytes, halves: Halves): Promise<Bytes> {
  for (const { name, one, two } of pairs(halves)) {
    const way = ways[name];
    const secret = way && (await unseal(wayKey(halfA, one, two), fromBase64Url(way)).catch(() => undefined));
    if (secret) return secret;
  }
  throw new DriveError("unavailable", "No two of these keepers' halves open the folder");
}

export interface WriteDocument extends Pick<Envelope, "folder" | "version" | "before" | "key" | "ways" | "open" | "listing"> {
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
