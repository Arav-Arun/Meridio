// Sharing without saying with whom. Everyone who gets into a folder does so under an address made for that folder alone,
// so Stellar shows that somebody has access and until when, but not who. See `Pass` in identity.ts for the keys.

import { BlockMissing, type Blocks } from "../blocks.ts";
import { type BoxKeys, boxKeys, lockFor, unlock } from "../boxes.ts";
import { type Bytes, concat, fromBase64Url, random, toBase64Url, toHex, utf8 } from "../bytes.ts";
import { seal, unseal } from "../crypto.ts";
import type { FolderKind } from "../document.ts";
import type { Grant } from "../generated/drive.ts";
import { openPass, type Pass, passAddress } from "../identity.ts";
import { isAddress } from "../names.ts";
import type { Context } from "./session.ts";

/** What sharing a folder hands over: its key half and enough to show it before opening. */
export interface Note {
  half: string;
  name: string;
  kind: FolderKind;
}

/** A pass this person holds, and what came with it. */
export interface Held {
  seed: string;
  pass: Pass;
  about: Note;
}

/** Whoever isn't a person, for the list of who has access. */
export const A_LINK = "link";
export const THE_SHOP = "shop";

/** What is stored for a pass. It looks the same for a person, a link and the shop. */
interface PassNote {
  /** The pass itself, locked for whoever it's for. A link carries its own, so there nobody can open this. */
  guest: string;
  about: string;
  /** Who it's for, locked for the folder's owner and whoever shared it. Nobody else can tell. */
  labels: string[];
}

/** Everything in a note is filled up to a multiple of this, so its size says nothing about what's inside. */
const FILL = 512;

const filled = (value: unknown): Bytes => {
  const text = utf8(JSON.stringify(value));
  return concat(text, utf8(" ".repeat((FILL - (text.length % FILL)) % FILL)));
};
const read = <T>(bytes: Bytes): T => JSON.parse(new TextDecoder().decode(bytes)) as T;

export interface NewPass {
  address: string;
  seed: Bytes;
  /** The note's IPFS address, for the grant on Stellar. */
  note: Bytes;
}

/** Makes a pass. `to` is somebody's box key, or nothing for a link. `seenBy` are the box keys that may learn who it's for. */
export async function makePass(blocks: Blocks, { to, label, about, seenBy }: { to?: Bytes; label: string; about: Note; seenBy: Bytes[] }): Promise<NewPass> {
  const seed = random(32);
  const note: PassNote = {
    guest: toBase64Url(await lockFor(to ?? boxKeys(random(32)).public, seed)),
    about: toBase64Url(await seal(openPass(seed).note, filled(about))),
    labels: await Promise.all(seenBy.map(async (box) => toBase64Url(await lockFor(box, filled({ label }))))),
  };
  return { address: passAddress(seed, to), seed, note: await blocks.put(utf8(JSON.stringify(note))) };
}

const isPass = (who: string): boolean => who.startsWith("G");

/** Opens a pass that was made for these keys. Gives nothing if it's somebody else's. */
export async function readPass(mine: BoxKeys, note: Bytes, address: string): Promise<Held | undefined> {
  try {
    const { guest, about } = read<PassNote>(note);
    const seed = await unlock(mine, fromBase64Url(guest));
    const pass = openPass(seed, mine);
    return pass.address === address ? { seed: toBase64Url(seed), pass, about: read<Note>(await unseal(pass.note, fromBase64Url(about))) } : undefined;
  } catch {
    return undefined;
  }
}

/** Opens the note of a link, which brings its pass along. */
export async function readLinkNote(pass: Pass, note: Bytes): Promise<Note> {
  return read<Note>(await unseal(pass.note, fromBase64Url(read<PassNote>(note).about)));
}

type People = readonly (readonly [string, Grant])[];

/** The passes in a folder's list that were made for these keys. */
export async function passesIn(blocks: Pick<Blocks, "get">, mine: BoxKeys, people: People): Promise<Held[]> {
  const found = await Promise.all(
    people.filter(([who]) => isPass(who)).map(async ([who, { note }]) => {
      const block = await blocks.get(new Uint8Array(note)).catch(() => undefined);
      return block && readPass(mine, block, who);
    }),
  );
  return found.filter((held) => held !== undefined);
}

/** Who each pass is for: an account, a link or the shop. Only the owner and whoever shared it can find out. */
export async function labelsIn(ctx: Context, people: People): Promise<Map<string, string>> {
  // A note that was never stored mustn't hide everybody else in the list.
  const labelFor = (who: string, note: Uint8Array) => labelOf(ctx, who, new Uint8Array(note)).catch((error: unknown) => {
    if (error instanceof BlockMissing) return undefined;
    throw error;
  });
  const labels = await Promise.all(people.filter(([who]) => isPass(who)).map(async ([who, { note }]) => [who, await labelFor(who, note)] as const));
  return new Map(labels.filter((entry): entry is [string, string] => entry[1] !== undefined));
}

function labelOf(ctx: Context, who: string, note: Bytes): Promise<string | undefined> {
  const name = toHex(note);
  let label = ctx.labels.get(name);
  if (!label) {
    label = openLabel(ctx, who, note);
    label.catch(() => ctx.labels.delete(name));
    ctx.labels.set(name, label);
  }
  return label;
}

async function openLabel(ctx: Context, who: string, note: Bytes): Promise<string | undefined> {
  const { account, identity } = ctx.session;
  const block = await ctx.blocks.get(note);
  return (await readLabel(identity.boxes, block)) ?? ((await readPass(identity.boxes, block, who)) && account);
}

/** Whoever shares a folder writes this, and can write anything. What makes no sense is the same as no label. */
export async function readLabel(mine: BoxKeys, note: Bytes): Promise<string | undefined> {
  try {
    for (const box of read<PassNote>(note).labels) {
      const opened = await unlock(mine, fromBase64Url(box)).catch(() => undefined);
      if (!opened) continue;
      const { label } = read<{ label: string }>(opened);
      return label === A_LINK || label === THE_SHOP || isAddress(label) ? label : undefined;
    }
  } catch {
    // Not a note at all.
  }
  return undefined;
}
