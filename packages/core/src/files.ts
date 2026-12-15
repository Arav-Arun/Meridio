import { type Api, MeridioError } from "./api.ts";
import type { Bytes } from "./bytes.ts";
import { lockContent, unlockContent } from "./content.ts";
import type { FileInfo } from "./envelope.ts";

/** Locked files in storage. One upload can be shared by several passes. */
export interface Stored {
  blob: string;
  key: Bytes;
  files: FileInfo[];
}

export interface Progress {
  step: "lock" | "upload";
  done: number;
}

/** Locks files on this device, then uploads them as one blob. */
export async function storeFiles(api: Api, files: File[], onProgress?: (progress: Progress) => void): Promise<Stored> {
  const locked = await lockContent(new Blob(files), (done) => onProgress?.({ step: "lock", done }));
  const blob = await api.store(locked.blob, (done) => onProgress?.({ step: "upload", done }));
  return { blob, key: locked.key, files: files.map(({ name, size, type }) => ({ name, size, type })) };
}

export async function unlockFiles(download: Response, key: Bytes, files: FileInfo[]): Promise<File[]> {
  if (!download.body) throw new MeridioError("unavailable");
  const content = await unlockContent(download.body, key, files.reduce((n, f) => n + f.size, 0));
  let at = 0;
  return files.map((f) => new File([content.slice(at, (at += f.size))], f.name, { type: f.type }));
}
