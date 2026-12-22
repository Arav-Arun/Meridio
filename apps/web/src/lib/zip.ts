import { Zip, ZipPassThrough } from "fflate";

export interface ZipFile {
  name: string;
  /** Names of the folders it goes in. */
  path: string[];
  load(): Promise<Blob>;
}

/** ZIP counts sizes and places in 32 bits, and files in 16. */
const MAX_BYTES = 0xffff_ffff;
const MAX_FILES = 0xffff;

/** Packs files without squeezing them. They're loaded one after another, and finished parts leave memory for the browser's own blob storage. */
export async function zipFiles(files: ZipFile[]): Promise<Blob> {
  if (files.length > MAX_FILES) throw new Error("There are too many files for one ZIP. Download some of the folders separately.");
  const parts: Blob[] = [];
  let size = 0;
  let problem: Error | undefined;
  const zip = new Zip((error, part) => {
    if (error) return void (problem = error);
    size += part.length;
    parts.push(new Blob([part as Uint8Array<ArrayBuffer>]));
  });
  const taken = new Set<string>();
  for (const file of files) {
    const entry = new ZipPassThrough(placeFor(file, taken));
    zip.add(entry);
    entry.push(new Uint8Array(await (await file.load()).arrayBuffer()), true);
    if (problem) throw problem;
    if (size > MAX_BYTES) break;
  }
  zip.end();
  if (problem) throw problem;
  if (size > MAX_BYTES) throw new Error("This is more than 4 GB, which is too much for one ZIP. Download some of the folders separately.");
  return new Blob(parts, { type: "application/zip" });
}

/** One name that can't climb out of its folder or break a file system. */
const safe = (raw: string): string => raw.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^\.+/, "_").trim() || "file";

/** Names come from inside the drive, so they mustn't lead out of the archive or onto each other. */
function placeFor({ name, path }: ZipFile, taken: Set<string>): string {
  const place = [...path, name].map(safe).join("/");
  const [, stem = place, ending = ""] = /^(.*[^/])(\.[^./]+)$/.exec(place) ?? [];
  let free = place;
  for (let copy = 1; taken.has(free.toLowerCase()); copy++) free = `${stem} (${copy})${ending}`;
  taken.add(free.toLowerCase());
  return free;
}
