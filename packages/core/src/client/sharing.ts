import { type Bytes, concat, fromHex, sha256, toBase64Url, toHex } from "../bytes.ts";
import { toCid } from "../blocks.ts";
import { lockFor } from "../boxes.ts";
import { driveInterface } from "../chain.ts";
import { seal } from "../crypto.ts";
import { type Action, type Grant, type Offer, Role, type Rule, type Sharing, type View } from "../generated/drive.ts";
import { readEntry } from "../history.ts";
import { guardKey } from "../identity.ts";
import { isAddress, shortAddress } from "../names.ts";
import { DriveError } from "./errors.ts";
import { type Activity, activity } from "./activity.ts";
import { act, sharingOf, view, viewAs } from "./actors.ts";
import { ensureAlone } from "./alone.ts";
import { addFolder, approve, change, halfOf, homeId, lock, newRecord, noteBytes, open, ownerBox, type Report, roleName, teamNoteKey } from "./folders.ts";
import { A_LINK, labelsIn, makePass, type NewPass, type Note, THE_SHOP } from "./passes.ts";
import type { Context } from "./session.ts";
import { walk } from "./tree.ts";
import type { AccessList, FileEntry, Folder, Member, NewSale, OwnerSigner, Person, Place, RoleName, Sale, ShareTerms } from "./types.ts";

const HISTORY_TRIES = 5;
const HISTORY_AGAIN_MS = 1_000;

const ROLES = { viewer: Role.Viewer, editor: Role.Editor, manager: Role.Manager } as const;

/** Finds somebody by the name they chose, or by account. Throws if they haven't set up Meridio. */
export async function findPerson(ctx: Context, who: string): Promise<Person> {
  const profile = isAddress(who) ? await ctx.chain.directory("profile", { account: who }) : await ctx.chain.directory("find", { name: who.toLowerCase().replace(/^@/, "") });
  if (!profile) throw new DriveError("no-such-person", `Nobody here is called ${who}`);
  return { account: profile.account, name: profile.name };
}

/** Whoever is getting in: an account, a link or the shop, and the box key their pass is locked for. A link has none. */
interface Guest {
  label: string;
  to?: Bytes;
}

export async function share(ctx: Context, place: Place, who: Person, terms: ShareTerms): Promise<string> {
  return ctx.receipts.run(`Share with ${who.name ?? shortAddress(who.account)}`, async (report) => {
    return (await letIn(ctx, place, { label: who.account, to: await ctx.boxKey(who.account) }, terms, report)).tx;
  });
}

/** Asks somebody for something: a folder only the two can open, where they can add files until it's due. */
export async function request(ctx: Context, what: string, who: Person, until: number | null): Promise<Folder> {
  return ctx.receipts.run(`Ask ${who.name ?? shortAddress(who.account)} for ${what}`, async (report) => {
    const child = newRecord(what, "request");
    const pass = await passFor(ctx, ctx.session.account, child, { label: who.account, to: await ctx.boxKey(who.account) }, report);
    return addFolder(ctx, homeId(ctx), child, { guest: { who: pass.address, grant: grantOf({ role: "editor", until }, pass.note) }, follows: false }, report);
  });
}

export async function shareWithTeam(ctx: Context, id: string, team: string, terms: ShareTerms): Promise<string> {
  return ctx.receipts.run("Share with a team", async (report) => {
    const note = await ctx.blocks.put(await seal(teamNoteKey(await halfOf(ctx, team)), noteBytes(await noteFor(ctx, id))));
    report({ label: "Key half locked for the team, then stored", cid: toCid(note) });
    const grant = grantOf(terms, note);
    const approval = await approve(ctx, id, { tag: "SharedWithTeam", values: [fromHex(team, 32), grant] });
    const tx = await act(ctx, id, "share_team", { id: fromHex(id, 32), team: fromHex(team, 32), grant, approval }, "Share a folder with a team.");
    report({ label: "Access recorded on Stellar", tx });
    return tx;
  });
}

/** Gives somebody who is already in more time, or less. Buyers buy again instead, and a link is made again. */
export const changeEnd = (ctx: Context, id: string, { kind, id: team, account, label, role }: Member, until: number): Promise<string> =>
  kind === "team" ? shareWithTeam(ctx, id, team, { role, until }) : share(ctx, { folder: id }, { account: account!, name: label }, { role, until });

export const canChangeEnd = ({ kind, account, until }: Member): boolean => until !== null && (kind === "team" || (kind === "person" && account !== undefined));

/** A link is a pass that nobody's name is on. Its secret stays after the #, which browsers never send to a server. */
export async function createLink(ctx: Context, place: Place, terms: ShareTerms): Promise<{ link: string; tx: string }> {
  return ctx.receipts.run("Make a link", async (report) => {
    const { id, seed, tx } = await letIn(ctx, place, { label: A_LINK }, terms, report);
    return { link: `${id}.${toBase64Url(seed!)}`, tx };
  });
}

/** Lets somebody into a folder, or into a file through the folder that stands for it. */
async function letIn(ctx: Context, { folder, file }: Place, guest: Guest, terms: ShareTerms, report: Report): Promise<{ id: string; tx: string; seed?: Bytes }> {
  let id = folder;
  if (file) {
    let first: NewPass | undefined;
    const made = await ensureAlone(ctx, { folder, file }, report, async (child) => {
      first = await passFor(ctx, (await view(ctx, folder)).owner, child, guest, report);
      return { who: first.address, grant: grantOf(terms, first.note) };
    });
    if (made.sharedTx) return { id: made.id, tx: made.sharedTx, seed: first!.seed };
    id = made.id;
  }
  const pass = (await passAlready(ctx, id, guest)) ?? (await passFor(ctx, (await view(ctx, id)).owner, await noteFor(ctx, id), guest, report));
  const grant = grantOf(terms, pass.note);
  const approval = await approve(ctx, id, { tag: "Shared", values: [pass.address, grant] });
  const tx = await act(ctx, id, "share", { id: fromHex(id, 32), who: pass.address, grant, approval }, "Share a folder.");
  report({ label: "Access recorded on Stellar, without saying whose", tx });
  return { id, tx, ...(pass.seed && { seed: pass.seed }) };
}

/** Changing somebody's role or end date keeps the pass they have, so they never have two. Every link is new. */
async function passAlready(ctx: Context, id: string, { label }: Guest): Promise<Omit<NewPass, "seed"> & { seed?: never } | undefined> {
  if (label === A_LINK) return undefined;
  const { people } = await sharingOf(ctx, id);
  const labels = await labelsIn(ctx, people);
  const found = people.find(([who]) => labels.get(who) === label);
  return found && { address: found[0], note: new Uint8Array(found[1].note) };
}

async function passFor(ctx: Context, owner: string, { half, name, kind }: Note, guest: Guest, report: Report): Promise<NewPass> {
  const mine = ctx.session.identity.boxes.public;
  const seenBy = owner === ctx.session.account ? [mine] : [await ownerBox(ctx, owner), mine];
  const pass = await makePass(ctx.blocks, { ...guest, about: { half, name, kind }, seenBy });
  report({ label: "One-time pass locked, then stored", cid: toCid(pass.note) });
  return pass;
}

async function noteFor(ctx: Context, id: string): Promise<Note> {
  const { contents } = await open(ctx, id);
  return { half: toBase64Url(await halfOf(ctx, id)), name: contents.name, kind: contents.kind };
}

const grantOf = ({ role, from, until }: ShareTerms, note: Bytes): Grant => ({ role: ROLES[role], from: BigInt(from ?? 0), until: until === null ? null : BigInt(until), note });

export async function unshare(ctx: Context, id: string, members: Pick<Member, "id" | "kind">[]): Promise<void> {
  await ctx.receipts.run(members.length === 1 ? "Remove access" : `Remove access for ${members.length}`, async (report) => {
    const people = members.filter((member) => member.kind !== "team").map((member) => member.id);
    const teams = members.filter((member) => member.kind === "team").map((member) => fromHex(member.id, 32));
    const tx = await act(ctx, id, "revoke", { id: fromHex(id, 32), people, teams }, "Remove somebody's access to a folder.");
    report({ label: "Access ended on Stellar, and the folder's key changed", tx });
  });
}

export const unshareEveryone = (ctx: Context, id: string): Promise<void> =>
  ctx.receipts.run("Remove everyone's access", async (report) => {
    // Programs that paid get their files through the shop, and what people paid for stays theirs.
    const needsShop = (await passAlready(ctx, id, { label: THE_SHOP })) !== undefined && (await hasBuyers(ctx, id));
    await lock(ctx, id, report);
    if (needsShop) await letShopIn(ctx, id, report);
    await closeToStrangers(ctx, id, report);
  });

export async function accessList(ctx: Context, id: string): Promise<AccessList> {
  const [{ owner, folder }, sharing] = await Promise.all([view(ctx, id), sharingOf(ctx, id)]);
  const envelope = sharing.offer.length > 0 ? (await open(ctx, id)).envelope : undefined;
  const [offer] = sharing.offer;
  const sale: Sale | null =
    offer && envelope?.listing
      ? {
          price: offer.price,
          token: offer.token,
          days: offer.days,
          payees: offer.payees.map(({ to, share }) => ({ to, percent: share / 100 })),
          listing: envelope.listing,
        }
      : null;
  return {
    owner: await ctx.person(owner),
    members: await members(ctx, id, sharing),
    above: await membersAbove(ctx, folder),
    rule: sharing.rule,
    sale,
    nextOwner: sharing.next_owner ? await ctx.person(sharing.next_owner) : null,
  };
}

/**
 * Everyone who gets in because they can open a folder this one is in, however far up. Stellar is asked directly, since
 * whoever was given only this folder can't open the ones above.
 */
async function membersAbove(ctx: Context, { follows, home }: View["folder"]): Promise<Member[]> {
  if (!follows || home.tag !== "Inside") return [];
  const id = toHex(home.values[0]);
  const [{ folder }, sharing] = await Promise.all([viewAs(ctx, id, ctx.session.account), sharingOf(ctx, id)]);
  const found = [...(await membersAbove(ctx, folder)), ...(await members(ctx, id, sharing))];
  // A team or a buyer can be in several of them. The nearest one counts.
  return [...new Map(found.map((member) => [member.id, member])).values()];
}

/** The contract keeps what each buyer paid for, but no list of them. The folder's history has everyone who ever bought it. */
async function buyers(ctx: Context, id: string): Promise<Member[]> {
  const now = Math.floor(Date.now() / 1000);
  const latest = new Map<string, number | null>();
  for (const { entry } of await ctx.api.activity(id)) {
    const { by, action } = readEntry(entry);
    if (action.tag === "Bought") latest.set(by, action.values[1] === null ? null : Number(action.values[1]));
  }
  return Promise.all(
    [...latest].map(async ([account, until]) => {
      const { name } = await ctx.person(account);
      return { id: account, account, kind: "buyer" as const, label: name ?? shortAddress(account), role: "viewer" as const, until, state: until !== null && until <= now ? ("ended" as const) : ("active" as const) };
    }),
  );
}

/** Everyone who was let into this folder itself, or paid for it. */
async function members(ctx: Context, id: string, { people, teams }: Sharing): Promise<Member[]> {
  const now = Math.floor(Date.now() / 1000);
  const labels = await labelsIn(ctx, people);
  const member = (id: string, grant: Grant, who: Pick<Member, "kind" | "label" | "account">): Member => {
    const from = Number(grant.from);
    const until = grant.until === null ? null : Number(grant.until);
    const state = until !== null && until <= now ? "ended" : from > now ? "waiting" : "active";
    return { id, ...who, role: roleName(grant.role) as Exclude<RoleName, "owner">, from, until, state };
  };
  const invited = await Promise.all([
    // Somebody could also have been let in openly, under their own account.
    ...people.map(async ([who, grant]) => member(who, grant, await whoseIs(ctx, labels.get(who) ?? (who.startsWith("C") ? who : undefined)))),
    ...teams.map(async ([team, grant]) => {
      const id = toHex(team);
      const name = await open(ctx, id).then(({ contents }) => contents.name, () => "A team");
      return member(id, grant, { kind: "team", label: name });
    }),
  ]);
  return [...invited, ...(await buyers(ctx, id))];
}

async function whoseIs(ctx: Context, label: string | undefined): Promise<Pick<Member, "kind" | "label" | "account">> {
  if (label === A_LINK) return { kind: "link", label: "Anyone with the link" };
  if (label === THE_SHOP) return { kind: "shop", label: "Meridio’s shop, for AI agents" };
  if (!label) return { kind: "person", label: "Somebody" };
  return { kind: "person", label: (await ctx.person(label)).name ?? shortAddress(label), account: label };
}

export async function setRule(ctx: Context, id: string, rule: Rule): Promise<void> {
  await ctx.receipts.run("Change who can open this", async (report) => {
    if (rule.tag !== "Closed") await openToStrangers(ctx, id, report);
    const approval = await approve(ctx, id, { tag: "RuleSet", values: [rule] });
    const tx = await act(ctx, id, "set_rule", { id: fromHex(id, 32), rule, approval }, "Change who can open a folder.");
    report({ label: "Rule recorded on Stellar", tx });
    if (rule.tag === "Closed") await closeToStrangers(ctx, id, report);
  });
}

/**
 * Nobody is around to share with a stranger, so the keepers get the other half too. Each has only its own part besides,
 * so it still takes two of them to open anything, and Stellar still decides who gets in.
 */
async function openToStrangers(ctx: Context, id: string, report: Report, listing?: Sale["listing"]): Promise<void> {
  const half = concat(fromHex(id, 32), await halfOf(ctx, id));
  const forKeepers = await Promise.all((await ctx.keepers.publicKeys()).map(async (box) => (box ? toBase64Url(await lockFor(box, half)) : "")));
  await change(ctx, id, report, () => undefined, { open: forKeepers, ...(listing && { listing }) });
}

/** A program that pays has no keys here, so the shop opens the folder for it, with a pass of its own that the owner can see and remove. */
async function letShopIn(ctx: Context, id: string, report: Report): Promise<void> {
  if (await passAlready(ctx, id, { label: THE_SHOP })) return;
  await letIn(ctx, { folder: id }, { label: THE_SHOP, to: await ctx.api.shop() }, { role: "viewer", until: null }, report);
}

async function sendShopAway(ctx: Context, id: string, report: Report): Promise<void> {
  const shop = await passAlready(ctx, id, { label: THE_SHOP });
  if (shop) report({ label: "The shop can't open it any more", tx: await act(ctx, id, "revoke", { id: fromHex(id, 32), people: [shop.address], teams: [] }, "Remove somebody's access to a folder.") });
}

/**
 * Takes the public listing off the folder's newest document once nothing is for sale. The keepers' copy of Half A and
 * the shop's pass go too, unless a rule or somebody who paid still needs them.
 */
export async function closeToStrangers(ctx: Context, id: string, report: Report): Promise<void> {
  const [{ envelope }, { rule, offer }] = await Promise.all([open(ctx, id), sharingOf(ctx, id)]);
  if (offer.length > 0 || (!envelope.open && !envelope.listing)) return;
  const bought = await hasBuyers(ctx, id);
  if (!bought) await sendShopAway(ctx, id, report);
  const needed = rule.tag !== "Closed" || bought;
  if (needed && !envelope.listing) return;
  await change(ctx, id, report, () => undefined, { listing: undefined, ...(!needed && { open: undefined }) });
}

// Cleanup follows an on-chain change. Its verified timestamp is a safe lower bound on ledger time.
export function needsBuyerAccess({ genuine, entries }: Activity): boolean {
  if (!genuine) return true;
  const latest = BigInt(entries[0]?.at ?? 0);
  return entries.some(({ action }) => action.tag === "Bought" && (action.values[1] === null || action.values[1] > latest));
}

/** Our copy of the history is a moment behind Stellar, so right after a change it's read again before assuming the worst. */
async function hasBuyers(ctx: Context, id: string): Promise<boolean> {
  let history = await activity(ctx, id);
  for (let tries = 1; !history.genuine && tries < HISTORY_TRIES; tries++) {
    await new Promise((resolve) => setTimeout(resolve, HISTORY_AGAIN_MS));
    history = await activity(ctx, id);
  }
  return needsBuyerAccess(history);
}

/** Every file a buyer gets: those in the folder, and in the folders inside it that open to the same people. */
async function filesForBuyers(ctx: Context, id: string): Promise<FileEntry[]> {
  const branches = await walk(ctx, id);
  const open = new Set([id]);
  // A folder always comes after the one it's in.
  for (const { folder } of branches) if (folder.follows && folder.parent && open.has(folder.parent)) open.add(folder.id);
  return branches.filter(({ folder }) => open.has(folder.id)).flatMap(({ files }) => files);
}

export async function sell(ctx: Context, id: string, offer: Offer, listing: NewSale["listing"]): Promise<void> {
  await ctx.receipts.run(`Sell ${listing.title}`, async (report) => {
    const files = await filesForBuyers(ctx, id);
    await openToStrangers(ctx, id, report, { ...listing, files: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0) });
    // Programs pay a single seller, so with several there's nothing for the shop to do.
    if (offer.payees.length === 1) await letShopIn(ctx, id, report);
    const approval = await approve(ctx, id, { tag: "OfferSet", values: [offer] });
    const tx = await act(ctx, id, "sell", { id: fromHex(id, 32), offer, approval }, "Put a folder up for sale.");
    report({ label: "Offer recorded on Stellar", tx });
  });
}

export async function stopSelling(ctx: Context, id: string): Promise<void> {
  await ctx.receipts.run("Stop selling", async (report) => {
    const tx = await act(ctx, id, "stop_selling", { id: fromHex(id, 32) }, "Stop selling a folder.");
    report({ label: "Offer ended on Stellar", tx });
    await closeToStrangers(ctx, id, report);
  });
}

const OWNER_SAYS = {
  offer_ownership: "Offer to give one of my folders to somebody else.",
  accept_ownership: "Become the owner of a folder.",
  guard: "Change the extra protection on a folder.",
};

/** These can't be undone by the owner alone, so a device's key isn't enough. A passkey or wallet has to approve. */
async function sendAsOwner(ctx: Context, key: OwnerSigner, method: keyof typeof OWNER_SAYS, args: ReturnType<typeof driveInterface.args>): Promise<string> {
  return ctx.sendAsOwner(key, { contract: ctx.chain.network.drive, method, args, says: OWNER_SAYS[method] });
}

export async function offerOwnership(ctx: Context, key: OwnerSigner, id: string, to: Person): Promise<void> {
  await ctx.receipts.run(`Offer ownership to ${to.name ?? shortAddress(to.account)}`, async (report) => {
    const note = await ctx.blocks.put(await lockFor(await ctx.boxKey(to.account), noteBytes(await noteFor(ctx, id))));
    const approval = await approve(ctx, id, { tag: "OwnershipOffered", values: [to.account, note] });
    const args = driveInterface.args("offer_ownership", { by: ctx.session.account, id: fromHex(id, 32), to: to.account, note, approval });
    report({ label: "Offer recorded on Stellar", tx: await sendAsOwner(ctx, key, "offer_ownership", args) });
  });
}

export async function acceptOwnership(ctx: Context, key: OwnerSigner, id: string): Promise<void> {
  await ctx.receipts.run("Become the owner", async (report) => {
    const args = driveInterface.args("accept_ownership", { by: ctx.session.account, id: fromHex(id, 32) });
    report({ label: "Ownership moved on Stellar", tx: await sendAsOwner(ctx, key, "accept_ownership", args) });
  });
}

export async function setGuard(ctx: Context, key: OwnerSigner, id: string, on: boolean): Promise<void> {
  await ctx.receipts.run(on ? "Turn on extra protection" : "Turn off extra protection", async (report) => {
    const fingerprint = on ? await sha256(guardKey(ctx.session.identity).public) : null;
    const action: Action = fingerprint ? { tag: "Guarded", values: [fingerprint] } : { tag: "Unguarded", values: undefined };
    const args = driveInterface.args("guard", { by: ctx.session.account, id: fromHex(id, 32), key: fingerprint, approval: await approve(ctx, id, action) });
    report({ label: "Protection changed on Stellar", tx: await sendAsOwner(ctx, key, "guard", args) });
  });
}
