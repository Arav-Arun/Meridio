import { fromHex } from "../bytes.ts";
import type { Action } from "../generated/drive.ts";
import { matches, readEntry } from "../history.ts";
import { view } from "./actors.ts";
import { labelsIn } from "./passes.ts";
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
  /** Who the passes in these entries belong to: an account, a link or the shop. Only for those who may know. */
  labels: Map<string, string>;
  /** Whether this is exactly the history Stellar vouches for. */
  genuine: boolean;
}

/** A folder's whole history, checked here against the one fingerprint the contract keeps. */
export async function activity(ctx: Context, id: string): Promise<Activity> {
  fromHex(id, 32);
  const [rows, { folder }] = await Promise.all([ctx.api.activity(id), view(ctx, id)]);
  const read = rows.map((row) => ({ ...row, ...readEntry(row.entry) }));
  const labels = await labelsIn(ctx, read.flatMap(({ action }) => (action.tag === "Shared" ? [action.values] : [])));
  const entries = await Promise.all(read.map(async ({ number, at, by, action, tx }) => ({ number, at: Number(at), by: await ctx.person(labels.get(by) ?? by), action, tx })));
  return { entries: entries.reverse(), labels, genuine: await matches(id, rows.map((row) => row.entry), folder) };
}
