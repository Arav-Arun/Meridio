// Opening a folder with nothing but a pass: what a link does, and what the shop does for a program that bought something.

import { type Bytes, fromBase64Url, same } from "../bytes.ts";
import type { Blocks } from "../blocks.ts";
import type { Chain } from "../chain.ts";
import { loadContent } from "../content.ts";
import { type FileVersion, openWays, readContents, readEnvelope } from "../document.ts";
import { Role, type View } from "../generated/drive.ts";
import { openPass } from "../identity.ts";
import { sharingOf, viewAs } from "./actors.ts";
import { DriveError } from "./errors.ts";
import type { Actor, Keepers } from "./keepers.ts";
import { readLinkNote } from "./passes.ts";

export interface Reader {
  chain: Chain;
  blocks: Pick<Blocks, "get">;
  keepers: Pick<Keepers, "ask">;
}

export interface FoundFile {
  id: string;
  folder: string;
  /** Names of the folders it's in, below the one that was opened. */
  path: string[];
  latest: FileVersion;
}

/** Every file that somebody can open in a folder and those inside it. Folders that are closed to them are left out. */
export async function openTree(reader: Reader, who: Actor, id: string, halfA: Bytes, path: string[] = [], seen?: View): Promise<{ name: string; files: FoundFile[] }> {
  const { folder } = seen ?? (await viewAs(reader, id, who.account));
  const envelope = await readEnvelope(reader.blocks, new Uint8Array(folder.content), id);
  const { ways, key } = envelope;
  if (!ways) throw new DriveError("no-access");
  const openWith = async (all: boolean) => openWays(ways, halfA, (await reader.keepers.ask(who, id, key, { all })).halves);
  const secret = await openWith(false).catch(() => openWith(true)).catch(async (error: unknown) => {
    // The keepers only know the newest document's key, so a save in this very moment hides the one we were reading.
    const now = await viewAs(reader, id, who.account);
    if (same(now.folder.content, folder.content)) throw error;
    return now;
  });
  if (!(secret instanceof Uint8Array)) return openTree(reader, who, id, halfA, path, secret);
  const { name, files, folders } = await readContents(envelope, secret);
  const inside = await Promise.all(
    folders.map(async (child) => {
      const view = await viewAs(reader, child.id, who.account).catch((error: unknown) => {
        if (error instanceof DriveError && error.code === "not-found") return undefined;
        throw error;
      });
      if (!view || view.access.role === Role.None) return [];
      return (await openTree(reader, who, child.id, fromBase64Url(child.half), [...path, child.name], view)).files;
    }),
  );
  return { name, files: [...files.map((file) => ({ id: file.id, folder: id, path, latest: file.versions.at(-1)! })), ...inside.flat()] };
}

export interface OpenedLink {
  name: string;
  until: number | null;
  files: LinkFile[];
}

export interface LinkFile {
  name: string;
  /** Names of the folders it's in, below the one that was shared. */
  path: string[];
  type: string;
  size: number;
  /** Check again before saving a preview that is already in memory. */
  checkAccess(): Promise<void>;
  load(onProgress?: (done: number) => void): Promise<Blob>;
}

/** Opens a link without an account. The contract and the keepers treat its pass like any other person's. */
export async function openLink(reader: Reader, link: string): Promise<OpenedLink> {
  if (!/^[0-9a-f]{64}\.[\w-]{43}$/.test(link)) throw new DriveError("not-found");
  const [id = "", secret = ""] = link.split(".");
  const pass = openPass(fromBase64Url(secret));
  const seen = await viewAs(reader, id, pass.address);
  if (seen.access.role === Role.None) throw new DriveError("no-access");
  const grant = (await sharingOf(reader, id)).people.find(([who]) => who === pass.address)?.[1];
  if (!grant) throw new DriveError("no-access");
  const { half } = await readLinkNote(pass, await reader.blocks.get(new Uint8Array(grant.note)));
  const { name, files } = await openTree(reader, { account: pass.address, boxes: pass.boxes, pass }, id, fromBase64Url(half), [], seen);
  return {
    name,
    until: seen.access.until === null ? null : Number(seen.access.until),
    files: files.map(({ folder, path, latest }) => {
      // The containing folder can lose inherited access while the link is still open.
      const checkAccess = async () => {
        const { access } = await viewAs(reader, folder, pass.address);
        if (access.role === Role.None) throw new DriveError("no-access");
      };
      return {
        name: latest.name, path, type: latest.type, size: latest.size, checkAccess,
        async load(onProgress) {
          await checkAccess();
          return loadContent(reader.blocks, latest, latest.type, onProgress);
        },
      };
    }),
  };
}
