import { fromHex, toBase64Url } from "../bytes.ts";
import { driveInterface, transfer } from "../chain.ts";
import { type Listing, readEnvelope } from "../document.ts";
import { Role } from "../generated/drive.ts";
import { sharingOf, view, viewAs } from "./actors.ts";
import { DriveError } from "./errors.ts";
import { change, halfOf, homeId, open, teamNote, toFolder } from "./folders.ts";
import type { Context } from "./session.ts";
import { acceptOwnership, closeToStrangers } from "./sharing.ts";
import type { Folder, OwnerSigner, Person, Sale } from "./types.ts";

export interface Received {
  folder: Folder;
  from: Person;
  /** The owner wants to hand the folder over, or did, and it still has to be added to My drive. */
  offered: boolean;
}

/** Folders other people shared, sold or offered to this account, including through a team. */
export async function received(ctx: Context): Promise<Received[]> {
  const { account } = ctx.session;
  await ctx.feed.update();
  // These are only places to look. Stellar says which of them this account can really open.
  const found = await Promise.all(
    (await ctx.feed.folders()).map(async (id) => {
      const seen = await lookedAt(ctx, id);
      if (!seen || (seen.owner === account && (await isListed(ctx, id)))) return undefined;
      const offered = seen.owner === account || (await sharingOf(ctx, id)).next_owner === account;
      if (seen.access.role === Role.None && !offered) return undefined;
      return { folder: toFolder(ctx, id, await describe(ctx, id), seen), from: await ctx.person(seen.owner), offered };
    }),
  );
  return found.filter((item) => item !== undefined);
}

/** A folder offered to somebody is closed to them until they accept, and they can still see that it's there. */
const lookedAt = (ctx: Context, id: string) =>
  view(ctx, id)
    .catch((error: unknown) => {
      if (error instanceof DriveError && error.code === "no-access") return viewAs(ctx, id, ctx.session.account);
      throw error;
    })
    .catch((error: unknown) => {
      if (error instanceof DriveError && error.code === "not-found") return undefined;
      throw error;
    });

const isListed = async (ctx: Context, id: string): Promise<boolean> =>
  (await open(ctx, homeId(ctx))).contents.folders.some((child) => child.id === id);

async function describe(ctx: Context, id: string): Promise<{ name: string; kind: Folder["kind"] }> {
  const note = ctx.passes.get(id)?.at(-1)?.about ?? (await teamNote(ctx, id).catch(() => undefined));
  return note ?? open(ctx, id).then(({ contents }) => contents, () => ({ name: "A folder", kind: "folder" as const }));
}

/** Takes over a folder and lists it in My drive. If that was interrupted halfway, it carries on from there. */
export async function accept(ctx: Context, key: OwnerSigner, id: string): Promise<void> {
  if ((await viewAs(ctx, id, ctx.session.account)).owner !== ctx.session.account) await acceptOwnership(ctx, key, id);
  // Everything in it is theirs now, so a pass they had for any of it no longer matters.
  ctx.actors.clear();
  const { contents } = await open(ctx, id);
  const half = toBase64Url(await halfOf(ctx, id));
  await ctx.receipts.run(`Add ${contents.name} to My drive`, (report) =>
    change(ctx, homeId(ctx), report, ({ folders }) => {
      if (!folders.some((child) => child.id === id)) folders.push({ id, kind: contents.kind, name: contents.name, half });
    }),
  );
  // Whatever the last owner was selling ended with the handover.
  await ctx.receipts.run(`Tidy up ${contents.name}`, (report) => closeToStrangers(ctx, id, report));
}

export interface ForSale extends Omit<Sale, "payees"> {
  id: string;
  seller: Person;
  listing: Listing;
  /** Whether programs can buy it over x402, which pays one seller. */
  forAgents: boolean;
  /** Whether the person looking has already bought it. */
  mine: boolean;
}

/** What a shop page shows. Anyone can read it, signed in or not. */
export async function forSale(ctx: Context, id: string): Promise<ForSale> {
  if (!/^[0-9a-f]{64}$/.test(id)) throw new DriveError("not-found");
  const { offer } = await sharingOf(ctx, id);
  const seen = await viewAs(ctx, id, ctx.me?.account ?? ctx.chain.network.drive);
  const { listing } = await readEnvelope(ctx.blocks, new Uint8Array(seen.folder.content), id);
  const [terms] = offer;
  if (!terms || !listing) throw new DriveError("not-found");
  const { price, token, days } = terms;
  return { id, price, token, days, listing, seller: await ctx.person(seen.owner), forAgents: terms.payees.length === 1, mine: seen.access.role !== Role.None };
}

/** One approval covers the price and who gets it. If any part fails, no money moves. */
export async function buy(ctx: Context, key: OwnerSigner, quote: Pick<ForSale, "id" | "price" | "token" | "days">): Promise<void> {
  const { id, price, token, days } = quote;
  const { account } = ctx.session;
  const { offer } = await sharingOf(ctx, id);
  const [terms] = offer;
  if (!terms || terms.price !== price || terms.token !== token || terms.days !== days) {
    throw new DriveError("stale", "The offer changed");
  }
  if ((await ctx.chain.balance(terms.token, account)) < price) throw new DriveError("too-little");
  await ctx.receipts.run("Buy", async (report) => {
    let left = price;
    const payments = terms.payees.map(({ to, share }, i) => {
      const part = i === terms.payees.length - 1 ? left : (price * BigInt(share)) / 10_000n;
      left -= part;
      return transfer(terms.token, account, to, part, "");
    });
    const call = {
      contract: ctx.chain.network.drive,
      method: "buy",
      args: driveInterface.args("buy", { by: account, id: fromHex(id, 32), price, days }),
      says: "Pay for a folder and open it.",
      calls: payments.filter((_, i) => terms.payees[i]!.share > 0),
    };
    report({ label: "Paid on Stellar", tx: await ctx.sendAsOwner(key, call) });
    ctx.actors.delete(id);
  });
}
