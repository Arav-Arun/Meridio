// A single file is shared, sold or handed over through a folder of its own that holds nothing else.

import type { ChildRecord, Contents, FileRecord } from "../document.ts";
import { DriveError } from "./errors.ts";
import { view } from "./actors.ts";
import { change, type Guest, lock, makeFolder, newRecord, open, type Report, relocate, together } from "./folders.ts";
import type { Context } from "./session.ts";
import type { Place } from "./types.ts";

type FilePlace = Required<Place>;

export function find(contents: Contents, id: string): FileRecord {
  const file = contents.files.find((candidate) => candidate.id === id);
  if (!file) throw new DriveError("not-found");
  return file;
}

/**
 * The folder that stands for a file, or the one it will get. Picking it before it's made lets an assistant's key be
 * limited to it in the meantime.
 */
export async function standIn(ctx: Context, { folder, file }: FilePlace): Promise<ChildRecord> {
  const { alone, versions } = find((await open(ctx, folder)).contents, file);
  if (alone) return alone;
  const name = `${folder}/${file}`;
  const planned = ctx.planned.get(name) ?? newRecord(versions.at(-1)!.name, "file");
  ctx.planned.set(name, planned);
  return planned;
}

/**
 * Makes sure a file has its own folder. A guest can get in with the same transaction, which is how sharing a file for
 * the first time takes one step instead of two. `letIn` says whether that happened.
 */
export async function ensureAlone(ctx: Context, { folder, file }: FilePlace, report: Report, invite?: (child: ChildRecord) => Promise<Guest>): Promise<{ id: string; letIn: boolean }> {
  const { contents, view: parent } = await open(ctx, folder);
  const { alone, ...record } = find(contents, file);
  if (alone && (await isThere(ctx, alone.id))) return { id: alone.id, letIn: false };
  const child = alone ?? (await standIn(ctx, { folder, file }));
  // A guard wants a signature over the folder's history, which starts only once the folder is there.
  const guest = parent.guard ? undefined : await invite?.(child);
  const make = () => makeFolder(ctx, folder, child, { files: [record], ...(guest && { guest }) }, report);
  if (alone) await make();
  else {
    await together(
      make,
      () => change(ctx, folder, report, (latest) => void (find(latest, file).alone = child)),
      () => change(ctx, folder, report, (latest) => void delete find(latest, file).alone),
    );
  }
  ctx.planned.delete(`${folder}/${file}`);
  return { id: child.id, letIn: guest !== undefined };
}

const isThere = (ctx: Context, id: string): Promise<boolean> =>
  view(ctx, id).then(() => true, (error: unknown) => {
    if (error instanceof DriveError && error.code === "not-found") return false;
    throw error;
  });

export const aloneFolder = async (ctx: Context, place: FilePlace): Promise<string> => {
  const child = await standIn(ctx, place);
  if (await isThere(ctx, child.id)) return child.id;
  return ctx.receipts.run(`Prepare ${child.name} for sharing`, async (report) => (await ensureAlone(ctx, place, report)).id);
};

/** People who were given a single file see its newest version too. */
export async function updateCopies(ctx: Context, report: Report, files: FileRecord[]): Promise<void> {
  const shared = files.filter((file) => file.alone);
  await Promise.all(
    shared.map(({ alone, ...file }) =>
      change(ctx, alone!.id, report, (contents) => {
        contents.name = file.versions.at(-1)!.name;
        contents.files = [file];
      }),
    ),
  );
}

interface Along {
  /** The files as they should be listed in their new place. */
  files: FileRecord[];
  /** Moves or closes their own folders on Stellar. It can run while the files are being listed. */
  settle(): Promise<void>;
}

/**
 * Takes the files' own folders along to where the files are going, so the people of the old place are left behind. In
 * somebody else's folder they can't come along, so there the sharing ends.
 */
export async function bringAlong(ctx: Context, files: FileRecord[], to: string, report: Report): Promise<Along> {
  const alone = files.flatMap((file) => file.alone?.id ?? []);
  if (alone.length === 0) return { files, settle: async () => undefined };
  if ((await view(ctx, to)).owner === ctx.session.account) {
    return { files, settle: async () => void (await Promise.all(alone.map((id) => relocate(ctx, id, to, report)))) };
  }
  return { files: files.map(({ alone: _, ...record }) => record), settle: async () => void (await Promise.all(alone.map((id) => lock(ctx, id, report)))) };
}
