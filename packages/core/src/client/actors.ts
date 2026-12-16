import { fromBase64Url, fromHex, toHex } from "../bytes.ts";
import { type Chain, ContractRefused } from "../chain.ts";
import { type Access, type Methods, Role, type Sharing, type View } from "../generated/drive.ts";
import { DriveError } from "./errors.ts";
import type { Actor } from "./keepers.ts";
import { type Held, passesIn } from "./passes.ts";
import type { Context } from "./session.ts";

/** The contract's "there is no such folder", from contracts/drive/src/types.rs. */
const NOT_FOUND = 1;

const missing = (error: unknown): never => {
  if (error instanceof ContractRefused && error.code === NOT_FOUND) throw new DriveError("not-found");
  throw error;
};

/** A folder's rules, and what they allow this address. */
export const viewAs = ({ chain }: { chain: Chain }, id: string, who: string): Promise<View> => chain.drive("view", { id: fromHex(id, 32), who }).catch(missing);

/** Who a folder itself is shared with, as Stellar has it. */
export const sharingOf = ({ chain }: { chain: Chain }, id: string): Promise<Sharing> => chain.drive("sharing", { id: fromHex(id, 32) }).catch(missing);

export const myself = ({ session: { account, identity } }: Context): Actor => ({ account, boxes: identity.boxes });

/** Keeps a pass, along with the key half that came with it. */
export function hold(ctx: Context, folder: string, held: Held): void {
  const others = (ctx.passes.get(folder) ?? []).filter(({ pass }) => pass.address !== held.pass.address);
  ctx.passes.set(folder, [...others, held]);
  ctx.halves.set(folder, fromBase64Url(held.about.half));
  ctx.actors.delete(folder);
}

/** Who this person is in a folder. Found once, and again after their access changed. */
export function actorIn(ctx: Context, id: string): Promise<Actor> {
  let actor = ctx.actors.get(id);
  if (!actor) {
    actor = findActor(ctx, id);
    ctx.actors.set(id, actor);
    actor.catch(() => ctx.actors.delete(id));
  }
  return actor;
}

async function findActor(ctx: Context, id: string): Promise<Actor> {
  const me = myself(ctx);
  const { owner, folder } = await viewAs(ctx, id, me.account);
  if (owner === me.account) return me;
  const known = await best(ctx, id, [me, ...actorsFrom(ctx.passes.get(id))]);
  if (known) return known;
  // The list of shares may not have arrived yet, so look at the folder itself, at its teams, and at the folder above.
  const { people, teams } = await sharingOf(ctx, id);
  for (const held of await passesIn(ctx.blocks, ctx.session.identity.boxes, people)) hold(ctx, id, held);
  const around = [...teams.map(([team]) => toHex(team)), ...(folder.home.tag === "Inside" ? [toHex(folder.home.values[0])] : [])];
  const others = await Promise.all(around.map((other) => actorIn(ctx, other).catch(() => undefined)));
  const found = await best(ctx, id, [...actorsFrom(ctx.passes.get(id)), ...others.filter((actor) => actor !== undefined)]);
  if (!found) throw new DriveError("no-access");
  return found;
}

const actorsFrom = (held: Held[] = []): Actor[] => held.map(({ pass }) => ({ account: pass.address, boxes: pass.boxes, pass }));

/** Somebody can have several ways into the same folder. The contract adds them up for one address, and here for several. */
async function best(ctx: Context, id: string, actors: Actor[]): Promise<Actor | undefined> {
  const options = await Promise.all(actors.map(async (actor) => ({ actor, access: (await viewAs(ctx, id, actor.account)).access })));
  const open = options.filter(({ access }) => access.role !== Role.None);
  return open.sort((a, b) => stronger(b.access) - stronger(a.access))[0]?.actor;
}

/** The role counts most, then how long it lasts. */
const stronger = ({ role, until }: Access): number => role * 1e12 + (until === null ? 1e11 : Number(until));

/** A folder as this person sees it. */
export async function view(ctx: Context, id: string): Promise<View> {
  const look = async () => viewAs(ctx, id, (await actorIn(ctx, id)).account);
  const seen = await look();
  if (seen.access.role !== Role.None) return seen;
  // They may have been let in again in another way.
  ctx.actors.delete(id);
  return look();
}

type Rest<N extends keyof Methods> = Omit<Methods[N]["args"], "by">;

/** Calls the drive as whoever this person is in that folder. Returns the transaction. */
export async function act<N extends keyof Methods>(ctx: Context, folder: string, method: N, args: Rest<N>, says: string): Promise<string> {
  return ctx.sendFrom(await actorIn(ctx, folder), folder, method, args, says);
}
