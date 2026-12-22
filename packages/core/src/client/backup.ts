// A way out that doesn't need us. The backup holds the same encrypted blocks our server has, and the recovery key opens
// them anywhere. Passkeys only work on our website, so without that key they'd be no help if the website were gone.

import { type Bytes, fromBase64Url, fromHex, toHex } from "../bytes.ts";
import { carBlock, carStart, readCar } from "../car.ts";
import { loadContent } from "../content.ts";
import { type Contents, type Envelope, openAsOwner, readContents } from "../document.ts";
import { identityFrom } from "../identity.ts";
import { isDriveError } from "./errors.ts";
import { change, homeId, open, type Opened } from "./folders.ts";
import type { Context } from "./session.ts";

const AT_ONCE = 6;

/** Opens everything this person owns, with nothing else. It stays the same for as long as they have the account. */
export const recoveryKey = (ctx: Context): string => toHex(ctx.session.identity.secret);

/** Everything in My drive, still encrypted, in one file. */
export async function backup(ctx: Context): Promise<Blob> {
  const names = [...new Set((await blocksOf(ctx, homeId(ctx))).map(toHex))].map((name) => fromHex(name, 32));
  const parts: Blob[] = [new Blob([carStart(names[0]!)])];
  for (let at = 0; at < names.length; at += AT_ONCE) {
    const blocks = await Promise.all(names.slice(at, at + AT_ONCE).map(async (name) => new Blob([carBlock(name, await ctx.blocks.get(name))])));
    parts.push(...blocks);
  }
  return new Blob(parts, { type: "application/vnd.ipld.car" });
}

/** A folder's document, every version of its files, and the same for everything inside it. */
async function blocksOf(ctx: Context, id: string): Promise<Bytes[]> {
  const opened = await open(ctx, id).catch((error: unknown) => {
    // Something that was given away can still be listed here, and is no longer theirs to keep.
    if (isDriveError(error) && (error.code === "no-access" || error.code === "not-found")) return undefined;
    throw error;
  });
  if (!opened) return [];
  const { view, contents: { files, folders } } = await lockedForMe(ctx, opened);
  const pieces = files.flatMap(({ versions }) => versions.flatMap(({ blocks }) => blocks.map(fromBase64Url)));
  const inside = [...folders.map((child) => child.id), ...files.flatMap(({ alone }) => alone?.id ?? [])];
  return [new Uint8Array(view.folder.content), ...pieces, ...(await Promise.all(inside.map((child) => blocksOf(ctx, child)))).flat()];
}

/** A folder somebody gave them is locked for its last owner until it's saved again, so the recovery key wouldn't open it. */
async function lockedForMe(ctx: Context, opened: Opened): Promise<Opened> {
  const { account, identity } = ctx.session;
  const { id, view, envelope, contents: { name } } = opened;
  if (view.owner !== account || (await openAsOwner(identity.boxes, envelope).then(() => true, () => false))) return opened;
  await ctx.receipts.run(`Lock ${name} for its new owner`, (report) => change(ctx, id, report, () => undefined));
  return open(ctx, id);
}

export interface RescuedFile {
  path: string[];
  name: string;
  load(): Promise<Blob>;
}

export interface Rescued {
  files: RescuedFile[];
  /** Every folder with the version that was found, for comparing with Stellar. */
  folders: { id: string; version: number }[];
  /** Folders this key doesn't open, by where they are. Everything else is still there. */
  locked: string[][];
}

/** Opens a backup with nothing but the recovery key: no account, no server and no network. */
export async function rescue(file: Bytes, key: string): Promise<Rescued> {
  const { boxes, home } = identityFrom(fromHex(key, 32));
  const { all, get } = await readCar(file);
  const newest = new Map<string, Envelope>();
  for (const block of all) {
    const envelope = asEnvelope(block);
    if (envelope && envelope.version > (newest.get(envelope.folder)?.version ?? 0)) newest.set(envelope.folder, envelope);
  }
  const top = newest.get(toHex(home.id));
  const contents = top && (await openAsOwner(boxes, top).then((secret) => readContents(top, secret)).catch(() => undefined));
  if (!contents) throw new Error("This recovery key doesn't open this backup");

  const locked: Rescued["locked"] = [];
  const folders: Rescued["folders"] = [{ id: toHex(home.id), version: top.version }];
  const collect = async ({ files, folders: children }: Contents, path: string[]): Promise<RescuedFile[]> => {
    const here = files.map(({ versions }) => {
      const latest = versions.at(-1)!;
      return { path, name: latest.name, load: () => loadContent({ get }, latest, latest.type) };
    });
    const inside = await Promise.all(
      children.map(async (child) => {
        const envelope = newest.get(child.id);
        if (!envelope) return [];
        const place = [...path, child.name];
        const inner = await openAsOwner(boxes, envelope).then((secret) => readContents(envelope, secret)).catch(() => undefined);
        if (!inner) {
          locked.push(place);
          return [];
        }
        folders.push({ id: child.id, version: envelope.version });
        return collect(inner, place);
      }),
    );
    return [...here, ...inside.flat()];
  };
  return { files: await collect(contents, []), folders, locked };
}

/** Documents are the only blocks that aren't encrypted as a whole. */
function asEnvelope(block: Bytes): Envelope | undefined {
  if (block[0] !== "{".charCodeAt(0)) return undefined;
  try {
    const envelope = JSON.parse(new TextDecoder().decode(block)) as Envelope;
    return envelope.v === 1 && envelope.owner ? envelope : undefined;
  } catch {
    return undefined;
  }
}
