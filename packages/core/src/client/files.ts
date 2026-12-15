import { random, toHex } from "../bytes.ts";
import type { ChildRecord, Contents, FileRecord, FileVersion } from "../document.ts";
import { fingerprint, loadContent, MAX_FILE, storeContent } from "../content.ts";
import { DriveError } from "./errors.ts";
import { Role } from "../generated/drive.ts";
import { change, homeId, lock, makeFolder, newRecord, open, toFile, view } from "./folders.ts";
import type { Context } from "./session.ts";
import type { FileEntry, Place } from "./types.ts";

type Progress = (done: number) => void;

export interface NewFile {
  name: string;
  data: Blob;
}

/** Stores several files and records them in one change, so many files cost no more than one. */
export async function upload(ctx: Context, folder: string, files: NewFile[], onProgress?: (file: number, done: number) => void): Promise<void> {
  if (files.length === 0) return;
  for (const { data } of files) if (data.size > MAX_FILE) throw new DriveError("too-large");
  const { access } = await view(ctx, folder);
  if (access.role === Role.None || access.role === Role.Viewer) throw new DriveError("no-access");
  const label = files.length === 1 ? files[0]!.name : `${files.length} files`;
  await ctx.receipts.run(`Upload ${label}`, async (report) => {
    const versions: FileVersion[] = [];
    for (const [i, { name, data }] of files.entries()) {
      const content = await storeContent(ctx.blocks, data, (done) => onProgress?.(i, done));
      versions.push({ ...content, name, type: data.type || "application/octet-stream", at: now(), by: ctx.session.account });
    }
    report({ label: `${label} encrypted here and stored on IPFS` });
    const ids = versions.map(() => toHex(random(8)));
    let changed: FileRecord[] = [];
    await change(ctx, folder, report, (contents) => {
      changed = versions.map((version, i) => addVersion(contents, version, ids[i]!));
    });
    await updateCopies(ctx, report, changed);
  });
}

/** A file with a name that's already there becomes its next version. */
function addVersion(contents: Contents, version: FileVersion, id: string): FileRecord {
  const found = contents.files.find((file) => file.versions.at(-1)!.name === version.name);
  if (found) {
    found.versions.push(version);
    return found;
  }
  const file: FileRecord = { id, versions: [version] };
  contents.files.push(file);
  return file;
}

/** People who were given a single file see its newest version too. */
async function updateCopies(ctx: Context, report: Parameters<typeof change>[2], files: FileRecord[]): Promise<void> {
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

/** The folder that holds only this file, so it can be shared, sold or handed over by itself. */
export async function aloneFolder(ctx: Context, { folder, file }: Required<Place>): Promise<string> {
  const { alone, ...record } = find((await open(ctx, folder)).contents, file);
  if (alone) return alone.id;
  const child = newRecord(record.versions.at(-1)!.name, "file");
  await ctx.receipts.run(`Prepare ${child.name} for sharing`, async (report) => {
    await Promise.all([
      makeFolder(ctx, folder, child, { files: [record] }, report),
      change(ctx, folder, report, (contents) => void (find(contents, file).alone = child)),
    ]);
  });
  return child.id;
}

export async function download(ctx: Context, { folder, id, version }: FileEntry, onProgress?: Progress): Promise<Blob> {
  const { versions } = find((await open(ctx, folder)).contents, id);
  const wanted = versions[version - 1];
  if (!wanted) throw new DriveError("not-found");
  return loadContent(ctx.blocks, wanted, wanted.type, onProgress);
}

export async function versions(ctx: Context, { folder, id }: FileEntry): Promise<FileEntry[]> {
  const record = find((await open(ctx, folder)).contents, id);
  const all = await Promise.all(record.versions.map((_, i) => toFile(ctx, folder, record, i + 1)));
  return all.reverse();
}

/** Puts an older version on top. The versions in between stay in the history. */
export async function restoreVersion(ctx: Context, { folder, id, version, name }: FileEntry): Promise<void> {
  await ctx.receipts.run(`Restore ${name}`, async (report) => {
    let record: FileRecord | undefined;
    await change(ctx, folder, report, (contents) => {
      record = find(contents, id);
      const old = record.versions[version - 1];
      if (!old) throw new DriveError("not-found");
      record.versions.push({ ...old, at: now(), by: ctx.session.account });
    });
    await updateCopies(ctx, report, [record!]);
  });
}

export async function renameFile(ctx: Context, { folder, id }: FileEntry, name: string): Promise<void> {
  await ctx.receipts.run(`Rename to ${name}`, async (report) => {
    let record: FileRecord | undefined;
    await change(ctx, folder, report, (contents) => {
      record = find(contents, id);
      for (const version of record.versions) version.name = name;
    });
    await updateCopies(ctx, report, [record!]);
  });
}

export async function deleteFiles(ctx: Context, folder: string, ids: string[]): Promise<void> {
  await ctx.receipts.run(ids.length === 1 ? "Delete a file" : `Delete ${ids.length} files`, async (report) => {
    const { contents } = await open(ctx, folder);
    // Anyone who was given one of these files loses it first.
    const shared = contents.files.filter((file) => ids.includes(file.id)).flatMap((file) => file.alone ?? []);
    await Promise.all(shared.map((child) => lock(ctx, child.id, report)));
    await change(ctx, folder, report, (latest) => void (latest.files = latest.files.filter((file) => !ids.includes(file.id))));
  });
}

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
      groups.map(({ into, isNew, files: ids }) => {
        const moving = files.filter((file) => ids.includes(file.id));
        return isNew
          ? makeFolder(ctx, from === homeId(ctx) ? null : from, into, { files: moving }, report)
          : change(ctx, into.id, report, (contents) => void contents.files.push(...moving));
      }),
    );
    // Files leave only after they have arrived, so nothing can be lost halfway.
    const moved = new Set(groups.flatMap((group) => group.files));
    await change(ctx, from, report, (contents) => {
      contents.files = contents.files.filter((file) => !moved.has(file.id));
      contents.folders.push(...groups.filter((group) => group.isNew).map((group) => group.into));
    });
  });
}

export async function move(ctx: Context, from: string, to: string, ids: string[]): Promise<void> {
  // Removing the source after a same-folder copy would remove both records.
  if (from === to || ids.length === 0) return;
  await ctx.receipts.run(ids.length === 1 ? "Move a file" : `Move ${ids.length} files`, async (report) => {
    const moving = (await open(ctx, from)).contents.files.filter((file) => ids.includes(file.id));
    await change(ctx, to, report, (contents) => void contents.files.push(...moving));
    await change(ctx, from, report, (contents) => void (contents.files = contents.files.filter((file) => !ids.includes(file.id))));
  });
}

/** The version of this file that a copy matches exactly, if any. */
export async function checkCopy(ctx: Context, { folder, id }: FileEntry, copy: Blob): Promise<FileEntry | null> {
  const record = find((await open(ctx, folder)).contents, id);
  const print = await fingerprint(copy);
  const at = record.versions.findLastIndex((version) => version.sha256 === print);
  return at < 0 ? null : toFile(ctx, folder, record, at + 1);
}

function find(contents: Contents, id: string): FileRecord {
  const file = contents.files.find((candidate) => candidate.id === id);
  if (!file) throw new DriveError("not-found");
  return file;
}

const now = () => Math.floor(Date.now() / 1000);
