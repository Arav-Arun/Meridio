import { fromHex, random } from "../bytes.ts";
import { accountInterface } from "../chain.ts";
import type { Methods } from "../generated/drive.ts";
import { signingKey } from "../identity.ts";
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
 * times, for ten minutes. It can't see any of the account's other keys.
 */
export async function withAssistant<T>(ctx: Context, { actions, folders, uses }: Limit, work: (ctx: Context) => Promise<T>): Promise<T> {
  const key = signingKey(random(32));
  const limit = { actions: [...actions], folders: folders.map((id) => fromHex(id, 32)), uses: uses + SPARE };
  const until = BigInt(Math.floor(Date.now() / 1000) + MINUTES * 60);
  const args = accountInterface.args("add_key", { id: key.public, key: { until, reach: { tag: "Assistant", values: [limit] } } });
  await ctx.send({ contract: ctx.session.account, method: "add_key", args, says: "Let the assistant do one job." });
  return work(ctx.actingWith(key));
}
