import { random, toHex } from "../bytes.ts";
import { fingerprint, loadContent, MAX_FILE, storeContent } from "../content.ts";
import type { Contents, FileRecord, FileVersion } from "../document.ts";
import { Role } from "../generated/drive.ts";
import { find, updateCopies } from "./alone.ts";
import { DriveError } from "./errors.ts";
import { view } from "./actors.ts";
import { change, lock, open, toFile } from "./folders.ts";
import type { Context } from "./session.ts";
import type { FileEntry } from "./types.ts";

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
    report({ label: `${label} encrypted here, then stored` });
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

/** The version of this file that a copy matches exactly, if any. */
export async function checkCopy(ctx: Context, { folder, id }: FileEntry, copy: Blob): Promise<FileEntry | null> {
  const record = find((await open(ctx, folder)).contents, id);
  const print = await fingerprint(copy);
  const at = record.versions.findLastIndex((version) => version.sha256 === print);
  return at < 0 ? null : toFile(ctx, folder, record, at + 1);
}

const now = () => Math.floor(Date.now() / 1000);
