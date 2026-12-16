import { type Blocks, readEntry, type ShareRow, toBase64, toHex } from "@meridio/core";
import type { IndexStore } from "./store.ts";

const AT_ONCE = 300;

/** Who was let in, from what Stellar announced. Passes come with their notes, so nobody has to ask us for one by name. */
export async function sharesAfter(store: Pick<IndexStore, "after">, blocks: Pick<Blocks, "get">, after: number): Promise<{ rows: ShareRow[]; next: number }> {
  const entries = store.after(after, AT_ONCE);
  const rows = await Promise.all(entries.map(({ folder, entry }) => readShare(blocks, folder, entry)));
  return { rows: rows.filter((row) => row !== undefined), next: entries.at(-1)?.at ?? after };
}

async function readShare(blocks: Pick<Blocks, "get">, folder: string, entry: string): Promise<ShareRow | undefined> {
  const { action, by } = readEntry(entry);
  switch (action.tag) {
    case "Shared": {
      const [who, { note }] = action.values;
      const block = await blocks.get(new Uint8Array(note)).catch(() => undefined);
      return { folder, who, ...(block && { note: toBase64(block) }) };
    }
    case "SharedWithTeam":
      return { folder, team: toHex(action.values[0]) };
    case "OwnershipOffered":
      return { folder, who: action.values[0] };
    case "Bought":
      return { folder, who: by };
    default:
      return undefined;
  }
}
