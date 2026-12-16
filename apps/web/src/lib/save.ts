import type { FileEntry, Folder } from "@meridio/core";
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

interface Packed {
  name: string;
  /** Names of the folders it goes in. */
  path: string[];
  load(): Promise<Blob>;
}

/** Downloads and opens each file here, then packs them. No server ever sees them together. */
export async function saveTogether(name: string, files: Packed[]): Promise<void> {
  async function* entries() {
    for (const file of files) yield { name: file.name, path: file.path, chunks: (await file.load()).stream() as unknown as AsyncIterable<Uint8Array> };
  }
  saveBlob(await zipBlob(entries()), `${name.replace(/[\\/]/g, "_")}.zip`);
}

/** A folder with everything in it. */
export async function saveFolder({ id, name }: Folder): Promise<void> {
  const branches = await drive.inside(id);
  const packed = branches.flatMap(({ folder, path, files }) => {
    const inside = folder.id === id ? [] : [...path.slice(1), folder.name];
    return files.map((file) => ({ name: file.name, path: inside, load: () => drive.download(file) }));
  });
  await saveTogether(name, packed);
}
