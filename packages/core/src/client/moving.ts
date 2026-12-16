import { toHex } from "../bytes.ts";
import type { ChildRecord, Contents, FileRecord } from "../document.ts";
import { bringAlong } from "./alone.ts";
import { DriveError } from "./errors.ts";
import { view } from "./actors.ts";
import { change, homeId, makeFolder, newRecord, open, relocate, type Report } from "./folders.ts";
import type { Context } from "./session.ts";
import type { Folder } from "./types.ts";

/** The contract's limit, and its error for going past it. */
const MAX_DEPTH = 6;
const TOO_DEEP = 5;

export interface Group {
  into: ChildRecord;
  isNew: boolean;
  files: string[];
}

/** Decides where files go before anything moves, so the plan can be shown, and a key limited to exactly these folders. */
export async function planGroups(ctx: Context, from: string, wanted: { name: string; files: string[] }[]): Promise<Group[]> {
  const { folders } = (await open(ctx, from)).contents;
  return wanted.map(({ name, files }) => {
    const existing = folders.find((child) => child.kind === "folder" && child.name.toLowerCase() === name.toLowerCase());
    return { into: existing ?? newRecord(name), isNew: !existing, files };
  });
}

export async function organize(ctx: Context, from: string, groups: Group[]): Promise<void> {
  await ctx.receipts.run(`Sort files into ${groups.length} folders`, async (report) => {
    const { files } = (await open(ctx, from)).contents;
    await Promise.all(
      groups.map(async ({ into, isNew, files: ids }) => {
        const moving = files.filter((file) => ids.includes(file.id));
        if (isNew) {
          await makeFolder(ctx, from === homeId(ctx) ? null : from, into, { files: moving }, report);
          await (await bringAlong(ctx, moving, into.id, report)).settle();
        } else await bringIn(ctx, into.id, moving, report);
      }),
    );
    const moved = new Set(groups.flatMap((group) => group.files));
    await change(ctx, from, report, (contents) => {
      contents.files = contents.files.filter((file) => !moved.has(file.id));
      contents.folders.push(...groups.filter((group) => group.isNew).map((group) => group.into));
    });
  });
}

async function bringIn(ctx: Context, to: string, moving: FileRecord[], report: Report): Promise<void> {
  const { files, settle } = await bringAlong(ctx, moving, to, report);
  const ids = new Set(files.map((file) => file.id));
  // Trying again after a move that stopped halfway must not list a file twice.
  const list = (contents: Contents) => void (contents.files = [...contents.files.filter((file) => !ids.has(file.id)), ...files]);
  await Promise.all([settle(), change(ctx, to, report, list)]);
}

/** Files leave only after they have arrived, so nothing can be lost halfway. */
export async function move(ctx: Context, from: string, to: string, ids: string[]): Promise<void> {
  if (from === to || ids.length === 0) return;
  await ctx.receipts.run(ids.length === 1 ? "Move a file" : `Move ${ids.length} files`, async (report) => {
    const moving = (await open(ctx, from)).contents.files.filter((file) => ids.includes(file.id));
    if (moving.length === 0) throw new DriveError("not-found");
    await bringIn(ctx, to, moving, report);
    await change(ctx, from, report, (contents) => void (contents.files = contents.files.filter((file) => !ids.includes(file.id))));
  });
}

/** Moves a folder with everything in it. People it was shared with by name keep their access. */
export async function moveFolder(ctx: Context, { id, name, parent }: Folder, to: string): Promise<void> {
  if (!parent) throw new DriveError("no-access");
  if (parent === to || id === to) return;
  await ctx.receipts.run(`Move ${name}`, async (report) => {
    const record = (await open(ctx, parent)).contents.folders.find((child) => child.id === id);
    if (!record) throw new DriveError("not-found");
    const [above, below] = await Promise.all([depthOf(ctx, to), heightOf(ctx, id)]);
    if (above + below > MAX_DEPTH) throw new DriveError("refused", "Too many folders inside each other", TOO_DEEP);
    await relocate(ctx, id, to, report);
    await change(ctx, to, report, (contents) => void (contents.folders = [...contents.folders.filter((child) => child.id !== id), record]));
    await change(ctx, parent, report, (contents) => void (contents.folders = contents.folders.filter((child) => child.id !== id)));
  });
}

/** How many folders deep this one is, counting itself. */
async function depthOf(ctx: Context, id: string): Promise<number> {
  const { home } = (await view(ctx, id)).folder;
  return home.tag === "Top" ? 1 : 1 + (await depthOf(ctx, toHex(home.values[0])));
}

/** How many levels a folder takes up, counting itself and the folders that stand for its files. */
async function heightOf(ctx: Context, id: string): Promise<number> {
  const { files, folders } = (await open(ctx, id)).contents;
  const inside = await Promise.all(folders.map((child) => heightOf(ctx, child.id).catch(() => 0)));
  return 1 + Math.max(0, files.some((file) => file.alone) ? 1 : 0, ...inside);
}
