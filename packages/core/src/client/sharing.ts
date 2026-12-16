import { type Bytes, concat, fromHex, random, sha256, toBase64Url, toHex } from "../bytes.ts";
import { toCid } from "../blocks.ts";
import { lockFor } from "../boxes.ts";
import { driveInterface } from "../chain.ts";
import { seal } from "../crypto.ts";
import { type Action, type Grant, Role, type Rule, type Sharing } from "../generated/drive.ts";
import { readEntry } from "../history.ts";
import { guardKey, linkKeys } from "../identity.ts";
import { isAddress, shortAddress } from "../names.ts";
import { DriveError } from "./errors.ts";
import { activity } from "./activity.ts";
import { ensureAlone } from "./alone.ts";
import { addFolder, approve, change, halfOf, homeId, lock, newRecord, noteBytes, open, type Report, roleName, sharingOf, teamNoteKey, view } from "./folders.ts";
import type { Context } from "./session.ts";
import { walk } from "./tree.ts";
import type { AccessList, FileEntry, Folder, Member, NewSale, OwnerSigner, Person, Place, RoleName, Sale, ShareTerms } from "./types.ts";

const ROLES = { viewer: Role.Viewer, editor: Role.Editor, manager: Role.Manager } as const;

/** Finds somebody by the name they chose, or by account. Throws if they haven't set up Meridio. */
export async function findPerson(ctx: Context, who: string): Promise<Person> {
  const profile = isAddress(who) ? await ctx.chain.directory("profile", { account: who }) : await ctx.chain.directory("find", { name: who.toLowerCase().replace(/^@/, "") });
  if (!profile) throw new DriveError("no-such-person", `Nobody here is called ${who}`);
  return { account: profile.account, name: profile.name };
}

/** Locks a folder's key half for whoever is getting in. */
type Lock = (note: Bytes) => Promise<Bytes>;

export async function share(ctx: Context, place: Place, who: Person, terms: ShareTerms): Promise<void> {
  await ctx.receipts.run(`Share with ${who.name ?? shortAddress(who.account)}`, async (report) => {
    const boxes = await ctx.boxKey(who.account);
    await letIn(ctx, place, who.account, terms, (note) => lockFor(boxes, note), report);
  });
}

/** Asks somebody for something: a folder only the two can open, where they can add files until it's due. */
export async function request(ctx: Context, what: string, who: Person, until: number | null): Promise<Folder> {
  return ctx.receipts.run(`Ask ${who.name ?? shortAddress(who.account)} for ${what}`, async (report) => {
    const child = newRecord(what, "request");
    const note = await lockFor(await ctx.boxKey(who.account), noteBytes({ half: child.half, name: child.name, kind: child.kind }));
    const guest = { who: who.account, grant: await grantFor(ctx, { role: "editor", until }, note, report) };
    return addFolder(ctx, homeId(ctx), child, { guest, follows: false }, report);
  });
}

export async function shareWithTeam(ctx: Context, id: string, team: string, terms: ShareTerms): Promise<void> {
  await ctx.receipts.run("Share with a team", async (report) => {
    const sealed = await seal(teamNoteKey(await halfOf(ctx, team)), await noteFor(ctx, id));
    const grant = await grantFor(ctx, terms, sealed, report);
    const action: Action = { tag: "SharedWithTeam", values: [fromHex(team, 32), grant] };
    const args = driveInterface.args("share_team", {
      by: ctx.session.account,
      id: fromHex(id, 32),
      team: fromHex(team, 32),
      grant,
      approval: await approve(ctx, id, action),
    });
    const tx = await ctx.send({ contract: ctx.chain.network.drive, method: "share_team", args, says: "Share a folder with a team." });
    report({ label: "Access recorded on Stellar", tx });
  });
}

/** A link is a person without an account. Its secret stays after the #, which browsers never send to a server. */
export async function shareByLink(ctx: Context, place: Place, terms: ShareTerms): Promise<string> {
  return ctx.receipts.run("Make a link", async (report) => {
    const secret = random(32);
    const keys = linkKeys(secret);
    const id = await letIn(ctx, place, keys.address, terms, (note) => seal(keys.note, note), report);
    return `${id}.${toBase64Url(secret)}`;
  });
}

/** Lets somebody into a folder, or into a file through the folder that stands for it. Returns that folder's id. */
async function letIn(ctx: Context, { folder, file }: Place, who: string, terms: ShareTerms, lock: Lock, report: Report): Promise<string> {
  let id = folder;
  if (file) {
    const made = await ensureAlone(ctx, { folder, file }, report, async ({ half, name, kind }) => ({ who, grant: await grantFor(ctx, terms, await lock(noteBytes({ half, name, kind })), report) }));
    if (made.letIn) return made.id;
    id = made.id;
  }
  const grant = await grantFor(ctx, terms, await lock(await noteFor(ctx, id)), report);
  const approval = await approve(ctx, id, { tag: "Shared", values: [who, grant] });
  const args = driveInterface.args("share", { by: ctx.session.account, id: fromHex(id, 32), who, grant, approval });
  const tx = await ctx.send({ contract: ctx.chain.network.drive, method: "share", args, says: "Share a folder." });
  report({ label: "Access recorded on Stellar", tx });
  return id;
}

async function noteFor(ctx: Context, id: string): Promise<Bytes> {
  const { contents } = await open(ctx, id);
  return noteBytes({ half: toBase64Url(await halfOf(ctx, id)), name: contents.name, kind: contents.kind });
}

async function grantFor(ctx: Context, { role, from, until }: ShareTerms, sealed: Bytes, report: Report): Promise<Grant> {
  const note = await ctx.blocks.put(sealed);
  report({ label: "Key half locked for them, then stored", cid: toCid(note) });
  return { role: ROLES[role], from: BigInt(from ?? 0), until: until === null ? null : BigInt(until), note };
}

export async function unshare(ctx: Context, id: string, members: Pick<Member, "id" | "kind">[]): Promise<void> {
  await ctx.receipts.run(members.length === 1 ? "Remove access" : `Remove access for ${members.length}`, async (report) => {
    const people = members.filter((member) => member.kind !== "team").map((member) => member.id);
    const teams = members.filter((member) => member.kind === "team").map((member) => fromHex(member.id, 32));
    const args = driveInterface.args("revoke", { by: ctx.session.account, id: fromHex(id, 32), people, teams });
    const tx = await ctx.send({ contract: ctx.chain.network.drive, method: "revoke", args, says: "Remove somebody's access to a folder." });
    report({ label: "Access ended on Stellar, and the folder's key changed", tx });
  });
}

export const unshareEveryone = (ctx: Context, id: string): Promise<void> =>
  ctx.receipts.run("Remove everyone's access", async (report) => {
    await lock(ctx, id, report);
    await closeToStrangers(ctx, id, report);
  });

export async function accessList(ctx: Context, id: string): Promise<AccessList> {
  const [{ owner, folder }, sharing] = await Promise.all([view(ctx, id), sharingOf(ctx, id)]);
  const envelope = sharing.offer.length > 0 ? (await open(ctx, id)).envelope : undefined;
  const [offer] = sharing.offer;
  const above = folder.follows && folder.home.tag === "Inside" ? toHex(folder.home.values[0]) : null;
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
    members: [...(await members(ctx, sharing.people, sharing.teams)), ...(await buyers(ctx, id))],
    above: above ? { folder: above, members: (await accessList(ctx, above)).members } : null,
    rule: sharing.rule,
    sale,
    nextOwner: sharing.next_owner ? await ctx.person(sharing.next_owner) : null,
  };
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
      return { id: account, kind: "buyer" as const, label: name ?? shortAddress(account), role: "viewer" as const, until, state: until !== null && until <= now ? ("ended" as const) : ("active" as const) };
    }),
  );
}

async function members(ctx: Context, people: Sharing["people"], teams: Sharing["teams"]): Promise<Member[]> {
  const now = Math.floor(Date.now() / 1000);
  const member = (id: string, kind: Member["kind"], label: string, grant: Grant): Member => {
    const from = Number(grant.from);
    const until = grant.until === null ? null : Number(grant.until);
    const state = until !== null && until <= now ? "ended" : from > now ? "waiting" : "active";
    return { id, kind, label, role: roleName(grant.role) as Exclude<RoleName, "owner">, from, until, state };
  };
  return Promise.all([
    ...people.map(async ([account, grant]) =>
      account.startsWith("G") ? member(account, "link", "Anyone with the link", grant) : member(account, "person", (await ctx.person(account)).name ?? shortAddress(account), grant),
    ),
    ...teams.map(async ([team, grant]) => {
      const id = toHex(team);
      const name = await open(ctx, id).then(({ contents }) => contents.name, () => "A team");
      return member(id, "team", name, grant);
    }),
  ]);
}

export async function setRule(ctx: Context, id: string, rule: Rule): Promise<void> {
  await ctx.receipts.run("Change who can open this", async (report) => {
    if (rule.tag !== "Closed") await openToStrangers(ctx, id, report);
    const approval = await approve(ctx, id, { tag: "RuleSet", values: [rule] });
    const args = driveInterface.args("set_rule", { by: ctx.session.account, id: fromHex(id, 32), rule, approval });
    const tx = await ctx.send({ contract: ctx.chain.network.drive, method: "set_rule", args, says: "Change who can open a folder." });
    report({ label: "Rule recorded on Stellar", tx });
    if (rule.tag === "Closed") await closeToStrangers(ctx, id, report);
  });
}

/** Nobody is around to share with a stranger, so the keeper gets the other half too. Stellar still decides who gets in. */
async function openToStrangers(ctx: Context, id: string, report: Report, listing?: Sale["listing"]): Promise<void> {
  const forKeeper = toBase64Url(await lockFor(await ctx.api.keeper(), concat(fromHex(id, 32), await halfOf(ctx, id))));
  await change(ctx, id, report, () => undefined, { open: forKeeper, ...(listing && { listing }) });
}

/**
 * Takes the public listing off the folder's newest document once nothing is for sale. The keeper's copy of Half A goes
 * too, unless a rule or somebody who paid still gets in with it.
 */
export async function closeToStrangers(ctx: Context, id: string, report: Report): Promise<void> {
  const [{ envelope }, { rule, offer }] = await Promise.all([open(ctx, id), sharingOf(ctx, id)]);
  if (offer.length > 0 || (!envelope.open && !envelope.listing)) return;
  const needed = rule.tag !== "Closed" || (await hasBuyers(ctx, id));
  if (needed && !envelope.listing) return;
  await change(ctx, id, report, () => undefined, { listing: undefined, ...(!needed && { open: undefined }) });
}

/** Somebody who paid must never lose access because our server forgot them, so only a complete history can say no. */
async function hasBuyers(ctx: Context, id: string): Promise<boolean> {
  const { genuine } = await activity(ctx, id);
  return !genuine || (await buyers(ctx, id)).some(({ state }) => state === "active");
}

/** Every file a buyer gets: those in the folder, and in the folders inside it that open to the same people. */
async function filesForBuyers(ctx: Context, id: string): Promise<FileEntry[]> {
  const branches = await walk(ctx, id);
  const open = new Set([id]);
  // A folder always comes after the one it's in.
  for (const { folder } of branches) if (folder.follows && folder.parent && open.has(folder.parent)) open.add(folder.id);
  return branches.filter(({ folder }) => open.has(folder.id)).flatMap(({ files }) => files);
}

export async function sell(ctx: Context, id: string, { price, token, days, payees, listing }: NewSale): Promise<void> {
  await ctx.receipts.run(`Sell ${listing.title}`, async (report) => {
    const files = await filesForBuyers(ctx, id);
    await openToStrangers(ctx, id, report, { ...listing, files: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0) });
    const offer = { price, token, days, payees: payees.map(({ to, percent }) => ({ to, share: Math.round(percent * 100) })) };
    const approval = await approve(ctx, id, { tag: "OfferSet", values: [offer] });
    const args = driveInterface.args("sell", { by: ctx.session.account, id: fromHex(id, 32), offer, approval });
    const tx = await ctx.send({ contract: ctx.chain.network.drive, method: "sell", args, says: "Put a folder up for sale." });
    report({ label: "Offer recorded on Stellar", tx });
  });
}

export async function stopSelling(ctx: Context, id: string): Promise<void> {
  await ctx.receipts.run("Stop selling", async (report) => {
    const args = driveInterface.args("stop_selling", { by: ctx.session.account, id: fromHex(id, 32) });
    const tx = await ctx.send({ contract: ctx.chain.network.drive, method: "stop_selling", args, says: "Stop selling a folder." });
    report({ label: "Offer ended on Stellar", tx });
    await closeToStrangers(ctx, id, report);
  });
}

const OWNER_SAYS = {
  offer_ownership: "Offer to give one of my folders to somebody else.",
  accept_ownership: "Become the owner of a folder.",
  guard: "Change the extra protection on a folder.",
};

/** These can't be undone by the owner alone, so a device's key isn't enough. The passkey or wallet has to approve. */
async function sendAsOwner(ctx: Context, key: OwnerSigner, method: keyof typeof OWNER_SAYS, args: ReturnType<typeof driveInterface.args>): Promise<string> {
  return ctx.sendAs({ account: ctx.session.account, sign: key.sign }, { contract: ctx.chain.network.drive, method, args, says: OWNER_SAYS[method] });
}

export async function offerOwnership(ctx: Context, key: OwnerSigner, id: string, to: Person): Promise<void> {
  await ctx.receipts.run(`Offer ownership to ${to.name ?? shortAddress(to.account)}`, async (report) => {
    const note = await ctx.blocks.put(await lockFor(await ctx.boxKey(to.account), await noteFor(ctx, id)));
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
