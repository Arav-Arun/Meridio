import { fromBase64Url, fromHex, toBase64Url, toHex } from "../bytes.ts";
import { unlock } from "../boxes.ts";
import { driveInterface, transfer } from "../chain.ts";
import { loadContent } from "../content.ts";
import { unseal } from "../crypto.ts";
import { type FileRecord, joinHalves, type Listing, readContents, readEnvelope } from "../document.ts";
import { Role } from "../generated/drive.ts";
import { linkKeys } from "../identity.ts";
import { DriveError } from "./errors.ts";
import { change, findNote, halfOf, homeId, open, toFolder, view } from "./folders.ts";
import type { Context } from "./session.ts";
import { acceptOwnership } from "./sharing.ts";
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
  const direct = await ctx.api.sharedWith(account);
  const viaTeams = direct.length > 0 ? await ctx.api.sharedWith(account, direct) : [];
  const ids = [...new Set([...direct, ...viaTeams])];
  if (ids.length === 0) return [];
  // The server only suggests folders. Stellar says which of them this account can really open.
  const views = await ctx.chain.drive("views", { ids: ids.map((id) => fromHex(id, 32)), who: account });
  const found = await Promise.all(
    views.map(async ([key, seen]) => {
      const id = toHex(key);
      if (seen.owner === account && (await isListed(ctx, id))) return undefined;
      const offered = seen.owner === account || (await ctx.chain.drive("sharing", { id: new Uint8Array(key) })).next_owner === account;
      if (seen.access.role === Role.None && !offered) return undefined;
      const label = await describe(ctx, id);
      return label && { folder: toFolder(ctx, id, label, seen), from: await ctx.person(seen.owner), offered };
    }),
  );
  return found.filter((item) => item !== undefined);
}

const isListed = async (ctx: Context, id: string): Promise<boolean> =>
  (await open(ctx, homeId(ctx))).contents.folders.some((child) => child.id === id);

async function describe(ctx: Context, id: string): Promise<{ name: string; kind: Folder["kind"] } | undefined> {
  const note = await findNote(ctx, id).catch(() => undefined);
  if (note) return note;
  return open(ctx, id).then(({ contents }) => contents, () => ({ name: "A folder", kind: "folder" as const }));
}

/** Takes over a folder and lists it in My drive. If that was interrupted halfway, it carries on from there. */
export async function accept(ctx: Context, key: OwnerSigner, id: string): Promise<void> {
  if ((await view(ctx, id)).owner !== ctx.session.account) await acceptOwnership(ctx, key, id);
  const { contents } = await open(ctx, id);
  const half = toBase64Url(await halfOf(ctx, id));
  await ctx.receipts.run(`Add ${contents.name} to My drive`, (report) =>
    change(ctx, homeId(ctx), report, ({ folders }) => {
      if (!folders.some((child) => child.id === id)) folders.push({ id, kind: contents.kind, name: contents.name, half });
    }),
  );
}

export interface OpenedLink {
  name: string;
  until: number | null;
  files: { name: string; type: string; size: number; load(onProgress?: (done: number) => void): Promise<Blob> }[];
}

/** Opens a link without an account. The contract and the keeper treat the link's key like any other person. */
export async function openLink(ctx: Context, link: string): Promise<OpenedLink> {
  if (!/^[0-9a-f]{64}\.[\w-]{43}$/.test(link)) throw new DriveError("not-found");
  const [id = "", secret = ""] = link.split(".");
  const keys = linkKeys(fromBase64Url(secret));
  const seen = await view(ctx, id, keys.address);
  if (seen.access.role === Role.None) throw new DriveError("no-access");
  const { people } = await ctx.chain.drive("sharing", { id: fromHex(id, 32) });
  const note = people.find(([who]) => who === keys.address)?.[1];
  if (!note) throw new DriveError("no-access");
  const { half } = JSON.parse(new TextDecoder().decode(await unseal(keys.note, await ctx.blocks.get(new Uint8Array(note.note))))) as { half: string };
  const envelope = await readEnvelope(ctx.blocks, new Uint8Array(seen.folder.content), id);
  const [box] = await ctx.api.halves(keys.address, [{ folder: id, key: envelope.key }], keys);
  const halfB = (await unlock(keys.boxes, box!)).slice(0, 32);
  const { name, files } = await readContents(envelope, joinHalves(fromBase64Url(half), halfB));
  return { name, until: seen.access.until === null ? null : Number(seen.access.until), files: files.map((file) => readable(ctx, file)) };
}

function readable(ctx: Context, { versions }: FileRecord): OpenedLink["files"][number] {
  const latest = versions.at(-1)!;
  return { name: latest.name, type: latest.type, size: latest.size, load: (onProgress) => loadContent(ctx.blocks, latest, latest.type, onProgress) };
}

export interface ForSale extends Omit<Sale, "payees"> {
  id: string;
  seller: Person;
  listing: Listing;
  /** Whether the person looking has already bought it. */
  mine: boolean;
}

/** What a shop page shows. Anyone can read it, signed in or not. */
export async function forSale(ctx: Context, id: string): Promise<ForSale> {
  if (!/^[0-9a-f]{64}$/.test(id)) throw new DriveError("not-found");
  const { offer } = await ctx.chain.drive("sharing", { id: fromHex(id, 32) });
  const seen = await view(ctx, id, ctx.me?.account ?? ctx.chain.network.drive);
  const { listing } = await readEnvelope(ctx.blocks, new Uint8Array(seen.folder.content), id);
  const [terms] = offer;
  if (!terms || !listing) throw new DriveError("not-found");
  const { price, token, days } = terms;
  return { id, price, token, days, listing, seller: await ctx.person(seen.owner), mine: seen.access.role !== Role.None };
}

/** One approval covers the price and who gets it. If any part fails, no money moves. */
export async function buy(ctx: Context, key: OwnerSigner, quote: Pick<ForSale, "id" | "price" | "token" | "days">): Promise<void> {
  const { id, price, token, days } = quote;
  const { account } = ctx.session;
  const { offer } = await ctx.chain.drive("sharing", { id: fromHex(id, 32) });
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
      args: driveInterface.args("buy", { by: account, id: fromHex(id, 32), price }),
      says: "Pay for a folder and open it.",
      calls: payments.filter((_, i) => terms.payees[i]!.share > 0),
    };
    report({ label: "Paid on Stellar", tx: await ctx.sendAs({ account, sign: key.sign }, call) });
  });
}
