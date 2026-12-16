import { fromHex, random } from "../bytes.ts";
import { accountInterface } from "../chain.ts";
import type { Methods } from "../generated/drive.ts";
import { signingKey } from "../identity.ts";
import { actorIn } from "./actors.ts";
import { DriveError } from "./errors.ts";
import type { Context } from "./session.ts";

/** What the person agreed to. The account contract enforces it, so a confused assistant can't go further. */
export interface Limit {
  actions: (keyof Methods)[];
  folders: string[];
  uses: number;
}

const MINUTES = 10;
/** Room for trying again when somebody else changes a folder at the same moment. */
const SPARE = 3;

/**
 * Gives the assistant a key of its own for one job. It works only for these actions, in these folders, this many
 * times, for ten minutes. It can't see any of the account's other keys, and it goes when this device is removed.
 */
export async function withAssistant<T>(ctx: Context, { actions, folders, uses }: Limit, work: (ctx: Context) => Promise<T>): Promise<T> {
  // In somebody else's folder a person acts with their pass, and the account contract can't limit that.
  const actors = await Promise.all(folders.map((id) => actorIn(ctx, id).catch(() => undefined)));
  if (actors.some((actor) => actor?.pass)) throw new DriveError("not-yours");
  const key = signingKey(random(32));
  const limit = { actions: [...actions], folders: folders.map((id) => fromHex(id, 32)), uses: uses + SPARE, device: ctx.session.device.public };
  const until = BigInt(Math.floor(Date.now() / 1000) + MINUTES * 60);
  const args = accountInterface.args("add_key", { id: key.public, key: { until, reach: { tag: "Assistant", values: [limit] } } });
  await ctx.send({ contract: ctx.session.account, method: "add_key", args, says: "Let the assistant do one job." });
  return work(ctx.actingWith(key));
}
