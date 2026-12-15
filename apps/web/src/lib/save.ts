import type { Branch, FileEntry } from "@meridio/core";
import { drive } from "./app.tsx";
import { zipBlob } from "./zip.ts";

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const saveFile = async (file: FileEntry): Promise<void> => saveBlob(await drive.download(file), file.name);

/** Downloads and opens each file here, then packs them. No server ever sees them together. */
export async function saveFolder(name: string, files: Branch["files"]): Promise<void> {
  async function* entries() {
    for (const file of files) {
      const blob = await drive.download(file);
      yield { name: file.name, chunks: blob.stream() as unknown as AsyncIterable<Uint8Array> };
    }
  }
  saveBlob(await zipBlob(entries()), `${name.replace(/[\\/]/g, "_")}.zip`);
}
