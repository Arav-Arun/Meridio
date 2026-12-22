import type { FileEntry, Folder } from "@meridio/core";
import { drive } from "./app.tsx";
import type { ZipFile } from "./zip.ts";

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
export async function saveTogether(name: string, files: ZipFile[]): Promise<void> {
  const { zipFiles } = await import("./zip.ts");
  saveBlob(await zipFiles(files), `${name.replace(/[\\/]/g, "_")}.zip`);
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
