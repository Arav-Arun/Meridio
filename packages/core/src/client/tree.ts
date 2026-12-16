import { isDriveError } from "./errors.ts";
import { homeId, page } from "./folders.ts";
import { received } from "./received.ts";
import type { Context } from "./session.ts";
import { accessList } from "./sharing.ts";
import type { AccessList, FileEntry, Folder } from "./types.ts";

export interface Branch {
  folder: Folder;
  /** Names of the folders above, from the top. */
  path: string[];
  files: FileEntry[];
}

/** Everything this person can open: their own drive, and what others shared with them. */
export async function everything(ctx: Context): Promise<Branch[]> {
  const shared = await received(ctx);
  const roots = [homeId(ctx), ...shared.filter((item) => item.folder.role).map((item) => item.folder.id)];
  const branches = await Promise.all(roots.map((id) => walk(ctx, id, [])));
  // A folder inside a shared one can also have been shared by itself.
  return [...new Map(branches.flat().map((branch) => [branch.folder.id, branch])).values()];
}

/** A folder and everything in it. `path` is where the folder itself is. */
export async function walk(ctx: Context, id: string, path: string[] = []): Promise<Branch[]> {
  // One broken or closed folder is left out. A bad connection isn't, or half a drive would look like all of it.
  const opened = await page(ctx, id).catch((error: unknown) => {
    if (isDriveError(error) && (error.code === "offline" || error.code === "unavailable")) throw error;
    return undefined;
  });
  if (!opened) return [];
  const { folder, folders, files } = opened;
  const inside = id === homeId(ctx) ? [] : [...path, folder.name];
  return [{ folder, path, files }, ...(await Promise.all(folders.map((child) => walk(ctx, child.id, inside)))).flat()];
}

/** A folder or single file of mine that somebody else can open. */
export interface SharedThing {
  id: string;
  name: string;
  path: string[];
  access: AccessList;
}

export async function sharedThings(ctx: Context, branches: Branch[]): Promise<SharedThing[]> {
  const mine = branches.filter(({ folder }) => folder.role === "owner" && folder.kind !== "team");
  const places = mine.flatMap(({ folder, path, files }) => {
    const isHome = folder.id === homeId(ctx);
    const inside = isHome ? [] : [...path, folder.name];
    const alone = files.flatMap((file) => (file.alone ? [{ id: file.alone, name: file.name, path: inside }] : []));
    return isHome ? alone : [{ id: folder.id, name: folder.name, path }, ...alone];
  });
  const things = await Promise.all(places.map(async (place) => ({ ...place, access: await accessList(ctx, place.id) })));
  return things.filter(({ access: { members, rule, sale, nextOwner } }) => members.length > 0 || rule.tag !== "Closed" || sale || nextOwner);
}
