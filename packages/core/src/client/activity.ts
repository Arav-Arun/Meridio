import { fromHex } from "../bytes.ts";
import type { Action } from "../generated/drive.ts";
import { matches, readEntry } from "../history.ts";
import { view } from "./folders.ts";
import type { Context } from "./session.ts";
import type { Person } from "./types.ts";

export interface ActivityEntry {
  number: number;
  at: number;
  by: Person;
  action: Action;
  tx: string;
}

export interface Activity {
  entries: ActivityEntry[];
  /** Whether this is exactly the history Stellar vouches for. */
  genuine: boolean;
}

/** A folder's whole history, checked here against the one fingerprint the contract keeps. */
export async function activity(ctx: Context, id: string): Promise<Activity> {
  fromHex(id, 32);
  const [rows, { folder }] = await Promise.all([ctx.api.activity(id), view(ctx, id)]);
  const entries = await Promise.all(
    rows.map(async ({ number, entry, tx }) => {
      const { at, by, action } = readEntry(entry);
      return { number, at: Number(at), by: await ctx.person(by), action, tx };
    }),
  );
  return { entries: entries.reverse(), genuine: await matches(rows.map((row) => row.entry), folder) };
}
