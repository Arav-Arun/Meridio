import { type Bytes, fromBase64Url, fromHex, random, same, toBase64Url, toHex } from "../bytes.ts";
import { toCid } from "../blocks.ts";
import { lockFor, unlock } from "../boxes.ts";
import { derive, unseal } from "../crypto.ts";
import { type ChildRecord, type Contents, type Envelope, FIRST_KEY, type FileRecord, type FolderKind, type Halves, lockWays, openAsOwner, openWays, readContents, readEnvelope, type Ways, writeDocument } from "../document.ts";
import { type Action, type Approval, type Grant, type Home, Role, type View } from "../generated/drive.ts";
import { approvalMessage } from "../history.ts";
import { guardKey } from "../identity.ts";
import { act, actorIn, myself, sharingOf, view } from "./actors.ts";
import { DriveError } from "./errors.ts";
import { type Actor, ENOUGH } from "./keepers.ts";
import type { Note } from "./passes.ts";
import type { Context } from "./session.ts";
import type { FileEntry, Folder, FolderPage, RoleName, Step } from "./types.ts";

export type Report = (step: Step) => void;

/** A folder whose rules were read from Stellar and whose document was opened. */
export interface Opened {
  id: string;
  view: View;
  envelope: Envelope;
  contents: Contents;
  /** The key this document is locked with. */
  secret: Bytes;
}

const ROLE_NAMES: Record<Role, RoleName | null> = {
  [Role.None]: null,
  [Role.Viewer]: "viewer",
  [Role.Editor]: "editor",
  [Role.Manager]: "manager",
  [Role.Owner]: "owner",
};
export const roleName = (role: Role): RoleName | null => ROLE_NAMES[role];

/** The contract's error number, from contracts/drive/src/types.rs. */
const STALE = 4;

const MAX_TRIES = 5;
const VIEWS_AT_ONCE = 20;

/** Stellar limits how much one question may read, so many folders take a few questions. Missing folders are left out. */
async function views(ctx: Context, ids: string[]): Promise<Map<string, View>> {
  // Where it isn't clear yet who they are, they're asked for as themselves.
  const actorFor = async (id: string) => (await ctx.actors.get(id)?.catch(() => undefined)) ?? myself(ctx);
  const byActor = Map.groupBy(await Promise.all(ids.map(async (id) => ({ id, who: (await actorFor(id)).account }))), ({ who }) => who);
  const groups = [...byActor].flatMap(([who, all]) => Array.from({ length: Math.ceil(all.length / VIEWS_AT_ONCE) }, (_, i) => ({ who, ids: all.slice(i * VIEWS_AT_ONCE, (i + 1) * VIEWS_AT_ONCE).map(({ id }) => fromHex(id, 32)) })));
  const answers = await Promise.all(groups.map((group) => ctx.chain.drive("views", group)));
  return new Map(answers.flat().map(([id, seen]) => [toHex(id), seen]));
}

export async function open(ctx: Context, id: string): Promise<Opened> {
  const seen = await view(ctx, id);
  if (seen.access.role === Role.None) throw new DriveError("no-access");
  const envelope = await readEnvelope(ctx.blocks, new Uint8Array(seen.folder.content), id);
  const secret = await secretOf(ctx, id, seen, envelope).catch(async (error: unknown) => {
    // The keepers only know the newest document's key, so a save in this very moment hides the one we were reading.
    if (same((await view(ctx, id)).folder.content, seen.folder.content)) throw error;
    return undefined;
  });
  if (!secret) return open(ctx, id);
  const contents = await readContents(envelope, secret);
  await remember(ctx, id, contents);
  return { id, view: seen, envelope, contents, secret };
}

/** Everything a folder lists brings its key half along, and whoever opened the folder can usually open those too. */
async function remember(ctx: Context, id: string, { files, folders }: Contents): Promise<void> {
  const actor = await actorIn(ctx, id);
  for (const child of [...folders, ...files.flatMap((file) => file.alone ?? [])]) {
    ctx.halves.set(child.id, fromBase64Url(child.half));
    if (!ctx.actors.has(child.id) && !ctx.passes.has(child.id)) ctx.actors.set(child.id, Promise.resolve(actor));
  }
}

/**
 * The key a document is locked with. The owner has a copy of their own. Everyone else needs two keepers, and so does a
 * new owner until they save a change, because the copy is still locked for the last one.
 */
async function secretOf(ctx: Context, id: string, { owner }: View, envelope: Envelope): Promise<Bytes> {
  const { account, identity } = ctx.session;
  const own = owner === account ? await openAsOwner(identity.boxes, envelope).catch(() => undefined) : undefined;
  if (own) return own;
  const { ways, key } = envelope;
  if (!ways) throw new DriveError("no-access", "Nobody but its owner can open this folder");
  const halfA = await halfOf(ctx, id);
  return openWays(ways, halfA, await keeperHalves(ctx, id, key)).catch(async () => openWays(ways, halfA, await keeperHalves(ctx, id, key, true)));
}

/** Two keepers are enough to open something. A save asks for all of them, so that any two will do later. */
async function keeperHalves(ctx: Context, folder: string, key: string, all = false, actor?: Actor): Promise<Halves> {
  const name = `${folder}:${key}`;
  const known = await ctx.keeperHalves.get(name)?.catch(() => undefined);
  if (known && (!all || known.size === ctx.keepers.count)) return known;
  const asked = Promise.resolve(actor ?? actorIn(ctx, folder)).then((who) => ctx.keepers.ask(who, folder, key, { all })).then(({ halves }) => halves);
  asked.catch(() => ctx.keeperHalves.delete(name));
  ctx.keeperHalves.set(name, asked);
  return asked;
}

/** Finds Half A: seen earlier, given to this person or a team of theirs, or listed in the folder above. */
export async function halfOf(ctx: Context, id: string): Promise<Bytes> {
  if (ctx.halves.has(id)) return ctx.halves.get(id)!;
  // Finding out who somebody is in a folder also finds the pass they were given for it, and the half that came along.
  const { owner, folder } = await view(ctx, id);
  const half =
    ctx.halves.get(id) ??
    (folder.home.tag === "Top" && owner === ctx.session.account ? await halfFromOwnNote(ctx, folder.home.values[1]) : undefined) ??
    (await halfFromTeams(ctx, id)) ??
    (await halfFromAbove(ctx, id, folder.home)) ??
    (await halfFromKeepers(ctx, id, new Uint8Array(folder.content)));
  if (!half) throw new DriveError("no-access", "Nobody gave this account the folder's key");
  ctx.halves.set(id, half);
  return half;
}

const halfFromOwnNote = async (ctx: Context, note: Uint8Array): Promise<Bytes> =>
  fromBase64Url(parseNote(await unlock(ctx.session.identity.boxes, await ctx.blocks.get(new Uint8Array(note)))).half);

const halfFromTeams = async (ctx: Context, id: string): Promise<Bytes | undefined> => {
  const note = await teamNote(ctx, id);
  return note && fromBase64Url(note.half);
};

async function halfFromAbove(ctx: Context, id: string, home: Home): Promise<Bytes | undefined> {
  if (home.tag !== "Inside") return undefined;
  await open(ctx, toHex(home.values[0])).catch(() => undefined);
  return ctx.halves.get(id);
}

/** Folders open to buyers or to a rule keep Half A with the keepers, locked inside the document. */
async function halfFromKeepers(ctx: Context, id: string, content: Bytes): Promise<Bytes | undefined> {
  const envelope = await readEnvelope(ctx.blocks, content, id);
  if (!envelope.open) return undefined;
  return (await ctx.keepers.ask(await actorIn(ctx, id), id, envelope.key, { open: envelope.open })).halfA;
}

/** The note that a team this person is in was given for a folder. */
export async function teamNote(ctx: Context, id: string): Promise<Note | undefined> {
  for (const [team, grant] of (await sharingOf(ctx, id)).teams) {
    const half = await halfOf(ctx, toHex(team)).catch(() => undefined);
    if (half) return parseNote(await unseal(teamNoteKey(half), await ctx.blocks.get(new Uint8Array(grant.note))));
  }
  return undefined;
}

export const teamNoteKey = (teamHalf: Bytes): Bytes => derive(teamHalf, "team/note");

const parseNote = (bytes: Bytes): Note => JSON.parse(new TextDecoder().decode(bytes)) as Note;

export const noteBytes = (note: Note): Bytes => new Uint8Array(new TextEncoder().encode(JSON.stringify(note)));

/** Changes to the unencrypted part of a document. */
export type EnvelopeChange = { [Field in "open" | "listing"]?: Envelope[Field] | undefined };

/**
 * Applies a change to the folder's newest version and puts the result on Stellar. If somebody else got there first, or
 * the folder's key changed meanwhile, it starts again, so `edit` can run more than once.
 */
export async function change(ctx: Context, id: string, report: Report, edit: (contents: Contents) => void, envelopeChange: EnvelopeChange = {}): Promise<void> {
  for (let tries = 1; ; tries++) {
    const { view: seen, envelope, contents, secret: before } = await open(ctx, id);
    edit(contents);
    const key = toHex(seen.key);
    const { open: forKeepers, listing } = { ...envelope, ...envelopeChange };
    // Somebody lost access since the last document, so this one gets a key they can't work out.
    const secret = key === envelope.key ? before : random(32);
    try {
      const ways = await waysFor(ctx, id, key, secret, key === envelope.key ? envelope.ways : undefined);
      const content = await writeDocument(ctx.blocks, {
        folder: id,
        version: seen.folder.version + 1,
        before: toHex(seen.folder.content),
        key,
        secret,
        owner: await ownerBox(ctx, seen.owner),
        contents,
        ...(ways && { ways }),
        ...(forKeepers && { open: forKeepers }),
        ...(listing && { listing }),
      });
      report({ label: "Encrypted document stored", cid: toCid(content) });
      const tx = await act(ctx, id, "commit", { id: fromHex(id, 32), version: seen.folder.version, lock: seen.key, content }, "Save a change to a folder.");
      report({ label: "Change recorded on Stellar", tx });
      await remember(ctx, id, contents);
      return;
    } catch (error) {
      // The keepers say no to a key that stopped being the folder's while we were writing. Opening it again tells for sure.
      const overtaken = error instanceof DriveError && (error.contractCode === STALE || error.code === "no-access");
      if (!overtaken || tries === MAX_TRIES) throw error;
    }
  }
}

/**
 * Locks a document's key for the people in the folder. My drive has none. If the keepers can't be reached, what the last
 * document had still works for the same key.
 */
async function waysFor(ctx: Context, id: string, key: string, secret: Bytes, last?: Ways): Promise<Ways | undefined> {
  const complete = (ctx.keepers.count * (ctx.keepers.count - 1)) / ENOUGH;
  if (id === homeId(ctx) || (last && Object.keys(last).length === complete)) return last;
  try {
    return { ...last, ...(await lockWays(secret, await halfOf(ctx, id), await keeperHalves(ctx, id, key, true))) };
  } catch (error) {
    if (last) return last;
    throw error;
  }
}

export const ownerBox = (ctx: Context, owner: string): Promise<Bytes> =>
  owner === ctx.session.account ? Promise.resolve(ctx.session.identity.boxes.public) : ctx.boxKey(owner);

/** Somebody to let in, with their part of the key already locked for them. */
export interface Guest {
  who: string;
  grant: Grant;
}

export interface NewFolder {
  files?: FileRecord[];
  folders?: ChildRecord[];
  /** Inside another folder: whether people who can open that one can open this one too. */
  follows?: boolean;
  /** Somebody who gets in from the start. */
  guest?: Guest;
}

/** A folder's id and Half A are made here, so it can be listed in the folder above while Stellar still works on it. */
export const newRecord = (name: string, kind: FolderKind = "folder"): ChildRecord => ({
  id: toHex(random(32)),
  kind,
  name,
  half: toBase64Url(random(32)),
});

export async function makeFolder(ctx: Context, parent: string | null, child: ChildRecord, wanted: NewFolder, report: Report): Promise<string> {
  const { account, identity } = ctx.session;
  const { files = [], folders = [], follows = true, guest } = wanted;
  const { id, kind, name, half } = child;
  const halfA = fromBase64Url(half);
  const actor = parent === null ? myself(ctx) : await actorIn(ctx, parent);
  const secret = random(32);
  // The keepers hand out the first key while the folder isn't on Stellar yet. Afterwards it follows the folder's rules.
  const ways = id === homeId(ctx) ? undefined : keeperHalves(ctx, id, FIRST_KEY, true, actor).then((halves) => lockWays(secret, halfA, halves));
  const note = parent === null ? await ctx.blocks.put(await lockFor(identity.boxes.public, noteBytes({ half, name, kind }))) : undefined;
  const home: Home = note ? { tag: "Top", values: [account, note] } : { tag: "Inside", values: [fromHex(parent!, 32)] };
  const owner = parent === null ? account : (await view(ctx, parent)).owner;
  const contents: Contents = { name, kind, files, folders };
  const content = await writeDocument(ctx.blocks, {
    folder: id,
    version: 1,
    before: null,
    key: FIRST_KEY,
    secret,
    owner: await ownerBox(ctx, owner),
    contents,
    ...(ways && { ways: await ways }),
  });
  report({ label: "Encrypted document stored", cid: toCid(content) });
  const made = { id: fromHex(id, 32), home, follows, content };
  const tx = guest
    ? await ctx.sendFrom(actor, parent ?? id, "create_shared", { ...made, ...guest }, "Make a folder and share it.")
    : await ctx.sendFrom(actor, parent ?? id, "create", made, "Make a folder.");
  report({ label: guest ? "Made and shared on Stellar" : "Folder made on Stellar", tx });
  ctx.halves.set(id, halfA);
  ctx.actors.set(id, Promise.resolve(actor));
  return tx;
}

/** My drive lists a person's own folders and teams. It is made once, the first time they sign in. */
export async function ensureHome(ctx: Context): Promise<void> {
  const { home } = ctx.session.identity;
  const exists = await view(ctx, toHex(home.id)).then(() => true, (error: unknown) => {
    if (error instanceof DriveError && error.code === "not-found") return false;
    throw error;
  });
  if (exists) return;
  const record: ChildRecord = { id: toHex(home.id), kind: "folder", name: "My drive", half: toBase64Url(home.half) };
  await ctx.receipts.run("Set up your drive", (report) => makeFolder(ctx, null, record, {}, report));
}

export const homeId = (ctx: Context): string => toHex(ctx.session.identity.home.id);

export const createFolder = (ctx: Context, parent: string, child: ChildRecord, wanted: NewFolder = {}): Promise<Folder> =>
  ctx.receipts.run(`Make ${child.name}`, (report) => addFolder(ctx, parent, child, wanted, report));

export async function addFolder(ctx: Context, parent: string, child: ChildRecord, wanted: NewFolder, report: Report): Promise<Folder> {
  await together(
    () => makeFolder(ctx, parent === homeId(ctx) ? null : parent, child, wanted, report),
    () => change(ctx, parent, report, (contents) => void contents.folders.push(child)),
    () => change(ctx, parent, report, (contents) => void (contents.folders = contents.folders.filter(({ id }) => id !== child.id))),
  );
  return toFolder(ctx, child.id, child, await view(ctx, child.id));
}

/**
 * Makes a folder and lists it above at the same time, which saves waiting for Stellar twice. If it couldn't be made, it
 * leaves the list again, so nothing points at a folder that isn't there.
 */
export async function together<T>(make: () => Promise<T>, list: () => Promise<void>, unlist: () => Promise<void>): Promise<T> {
  const [made, listed] = await Promise.allSettled([make(), list()]);
  if (made.status === "rejected") {
    if (listed.status === "fulfilled") await unlist().catch(() => undefined);
    throw made.reason;
  }
  if (listed.status === "rejected") throw listed.reason;
  return made.value;
}

export async function page(ctx: Context, id: string): Promise<FolderPage> {
  const opened = await open(ctx, id);
  const { contents } = opened;
  const seenNow = await views(ctx, contents.folders.map((child) => child.id));
  const folders = contents.folders.flatMap((child) => {
    const seen = seenNow.get(child.id);
    return seen && seen.access.role !== Role.None ? toFolder(ctx, child.id, child, seen) : [];
  });
  return { folder: toFolder(ctx, id, contents, opened.view), folders, files: await Promise.all(contents.files.map((file) => toFile(ctx, id, file))) };
}

export function toFolder(ctx: Context, id: string, { name, kind }: { name: string; kind: FolderKind }, seen: View): Folder {
  return {
    id,
    name,
    kind,
    parent: parentOf(ctx, id, seen),
    role: roleName(seen.access.role),
    until: seen.access.until === null ? null : Number(seen.access.until),
    owner: seen.owner,
    version: seen.folder.version,
    guarded: seen.guard !== null,
    follows: seen.folder.follows,
  };
}

/** The folder that lists this one. A person's own top folders are listed in My drive. */
function parentOf(ctx: Context, id: string, { folder: { home }, owner }: View): string | null {
  if (home.tag === "Inside") return toHex(home.values[0]);
  return owner === ctx.session.account && id !== homeId(ctx) ? homeId(ctx) : null;
}

export async function toFile(ctx: Context, folder: string, { id, versions, alone }: FileRecord, version = versions.length): Promise<FileEntry> {
  const { name, type, size, at, by } = versions[version - 1]!;
  return { id, folder, name, type, size, version, at, by: await ctx.person(by), alone: alone?.id ?? null };
}

export async function rename(ctx: Context, id: string, name: string): Promise<void> {
  await ctx.receipts.run(`Rename to ${name}`, async (report) => {
    const parent = parentOf(ctx, id, await view(ctx, id));
    await Promise.all([
      change(ctx, id, report, (contents) => void (contents.name = name)),
      parent && change(ctx, parent, report, ({ folders }) => void folders.filter((child) => child.id === id).forEach((child) => (child.name = name))),
    ]);
  });
}

/** Ends everyone's access at once, along with every rule and offer. */
export async function lock(ctx: Context, id: string, report: Report): Promise<void> {
  const tx = await act(ctx, id, "lock", { id: fromHex(id, 32) }, "Stop sharing a folder with anyone.");
  report({ label: "Everyone's access ended on Stellar", tx });
}

/** The second, quantum-safe signature that guarded folders ask for. */
export async function approve(ctx: Context, id: string, action: Action): Promise<Approval | null> {
  const { guard, folder } = await view(ctx, id);
  if (!guard) return null;
  const key = guardKey(ctx.session.identity);
  return { key: key.public, signature: key.sign(await approvalMessage(folder.history, action)) };
}

/** Puts a folder inside another one on Stellar. From then on, only the new place's people and its own can open it. */
export async function relocate(ctx: Context, id: string, to: string, report: Report): Promise<void> {
  const above = fromHex(to, 32);
  const tx = await act(ctx, id, "relocate", { id: fromHex(id, 32), to: above, approval: await approve(ctx, id, { tag: "Moved", values: [above] }) }, "Move a folder.");
  report({ label: "Moved on Stellar, and its key changed", tx });
}

/** Whether anyone was let into this folder by itself: people, teams, a rule, an offer, or a future owner. */
async function isOpen(ctx: Context, id: string): Promise<boolean> {
  const { people, teams, rule, offer, next_owner: next } = await sharingOf(ctx, id);
  return people.length > 0 || teams.length > 0 || offer.length > 0 || rule.tag !== "Closed" || next !== null;
}

/**
 * Everything inside a folder that was shared by itself. Those people don't depend on the folder, so ending its own
 * access wouldn't reach them.
 */
export async function openInside(ctx: Context, id: string): Promise<string[]> {
  const { contents, view: seen } = await open(ctx, id);
  const alone = contents.files.flatMap((file) => file.alone ?? []);
  const inside = await views(ctx, [...contents.folders, ...alone].map((child) => child.id));
  // Folders that were given away are still listed here, but they're somebody else's now.
  const mine = (child: ChildRecord) => inside.get(child.id)?.owner === seen.owner;
  const [direct, deeper] = await Promise.all([
    Promise.all([...contents.folders, ...alone].filter(mine).map(async (child) => ((await isOpen(ctx, child.id)) ? [child.id] : []))),
    Promise.all(contents.folders.filter(mine).map((child) => openInside(ctx, child.id))),
  ]);
  return [...direct, ...deeper].flat();
}

/** Ends all access to a folder and to everything in it, then takes it out of the one above. */
export async function removeFolder(ctx: Context, { id, name, parent }: Folder): Promise<void> {
  await ctx.receipts.run(`Delete ${name}`, async (report) => {
    const inside = await openInside(ctx, id);
    await Promise.all([id, ...inside].map((each) => lock(ctx, each, report)));
    if (parent) await change(ctx, parent, report, (contents) => void (contents.folders = contents.folders.filter((child) => child.id !== id)));
  });
}
