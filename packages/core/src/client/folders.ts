import { type Bytes, fromBase64Url, fromHex, random, toBase64Url, toHex } from "../bytes.ts";
import { toCid } from "../blocks.ts";
import { lockFor, unlock } from "../boxes.ts";
import { ContractRefused, driveInterface } from "../chain.ts";
import { derive, unseal } from "../crypto.ts";
import { type ChildRecord, type Contents, type Envelope, type FileRecord, type FolderKind, joinHalves, openAsOwner, readContents, readEnvelope, writeDocument } from "../document.ts";
import { type Home, Role, type View } from "../generated/drive.ts";
import { DriveError } from "./errors.ts";
import type { Context } from "./session.ts";
import type { FileEntry, Folder, FolderPage, RoleName, Step } from "./types.ts";

type Report = (step: Step) => void;

/** A folder whose rules were read from Stellar and whose document was opened. */
export interface Opened {
  id: string;
  view: View;
  envelope: Envelope;
  contents: Contents;
}

/** What sharing a folder hands over: its key half and enough to show it before opening. */
export interface Note {
  half: string;
  name: string;
  kind: FolderKind;
}

const ROLE_NAMES: Record<Role, RoleName | null> = {
  [Role.None]: null,
  [Role.Viewer]: "viewer",
  [Role.Editor]: "editor",
  [Role.Manager]: "manager",
  [Role.Owner]: "owner",
};
export const roleName = (role: Role): RoleName | null => ROLE_NAMES[role];

/** The contract's error numbers, from contracts/drive/src/types.rs. */
const NOT_FOUND = 1;
const STALE = 4;

const MAX_TRIES = 5;

/** The name of every folder's first key. Later ones are named by the contract. */
const FIRST_KEY = "0".repeat(64);

export async function view(ctx: Context, id: string, who = ctx.session.account): Promise<View> {
  return ctx.chain.drive("view", { id: fromHex(id, 32), who }).catch((error: unknown) => {
    if (error instanceof ContractRefused && error.code === NOT_FOUND) throw new DriveError("not-found");
    throw error;
  });
}

export async function open(ctx: Context, id: string): Promise<Opened> {
  const seen = await view(ctx, id);
  if (seen.access.role === Role.None) throw new DriveError("no-access");
  const envelope = await readEnvelope(ctx.blocks, new Uint8Array(seen.folder.content), id);
  const secret = await secretFor(ctx, id, seen, envelope.key, envelope);
  const contents = await readContents(envelope, secret);
  remember(ctx, contents);
  return { id, view: seen, envelope, contents };
}

/** Everything a folder lists brings its key half along, so going deeper needs no extra lookups. */
function remember(ctx: Context, { files, folders }: Contents): void {
  for (const child of [...folders, ...files.flatMap((file) => file.alone ?? [])]) ctx.halves.set(child.id, fromBase64Url(child.half));
}

/**
 * The whole key with this name. The owner can read it from the document. Everyone else needs the keeper's half, and so
 * does a new owner until they save a change, because the document is still locked for the last one.
 */
function secretFor(ctx: Context, id: string, seen: View, key: string, envelope?: Envelope): Promise<Bytes> {
  const name = `${id}:${key}`;
  let secret = ctx.secrets.get(name);
  if (!secret) {
    const { account, identity } = ctx.session;
    const fromHalves = () => Promise.all([halfOf(ctx, id, seen), keeperHalf(ctx, id, key)]).then(([a, b]) => joinHalves(a, b));
    secret = seen.owner === account && envelope?.key === key ? openAsOwner(identity.boxes, envelope).catch(fromHalves) : fromHalves();
    secret.catch(() => ctx.secrets.delete(name));
    ctx.secrets.set(name, secret);
  }
  return secret;
}

async function keeperHalf(ctx: Context, folder: string, key: string): Promise<Bytes> {
  const { account, identity } = ctx.session;
  const [box] = await ctx.api.halves(account, [{ folder, key }]);
  return unlock(identity.boxes, box!).then((bytes) => bytes.slice(0, 32));
}

/** Finds Half A: seen earlier, given to this person or a team of theirs, or listed in the folder above. */
export async function halfOf(ctx: Context, id: string, seen?: View): Promise<Bytes> {
  const known = ctx.halves.get(id);
  if (known) return known;
  const { folder, owner } = seen ?? (await view(ctx, id));
  const half = (await halfFromNotes(ctx, id, folder.home, owner)) ?? (await halfFromAbove(ctx, id, folder.home)) ?? (await halfFromKeeper(ctx, id, new Uint8Array(folder.content)));
  if (!half) throw new DriveError("no-access", "Nobody gave this account the folder's key");
  ctx.halves.set(id, half);
  return half;
}

async function halfFromNotes(ctx: Context, id: string, home: Home, owner: string): Promise<Bytes | undefined> {
  if (home.tag === "Top" && owner === ctx.session.account) return (await readNote(ctx, home.values[1])).half;
  const note = await findNote(ctx, id);
  return note && fromBase64Url(note.half);
}

async function halfFromAbove(ctx: Context, id: string, home: Home): Promise<Bytes | undefined> {
  if (home.tag !== "Inside") return undefined;
  await open(ctx, toHex(home.values[0])).catch(() => undefined);
  return ctx.halves.get(id);
}

/** Folders open to buyers or to a rule keep Half A with the keeper, locked inside the document. */
async function halfFromKeeper(ctx: Context, id: string, content: Bytes): Promise<Bytes | undefined> {
  const envelope = await readEnvelope(ctx.blocks, content, id);
  if (!envelope.open) return undefined;
  const { account, identity } = ctx.session;
  const [box] = await ctx.api.halves(account, [{ folder: id, key: envelope.key }]);
  const both = await unlock(identity.boxes, box!);
  return both.length === 64 ? both.slice(32) : undefined;
}

/** The note this person, or a team they are in, was given for a folder. */
export async function findNote(ctx: Context, id: string): Promise<Note | undefined> {
  const { people, teams } = await ctx.chain.drive("sharing", { id: fromHex(id, 32) });
  const mine = people.find(([who]) => who === ctx.session.account)?.[1];
  if (mine) return parseNote(await unlock(ctx.session.identity.boxes, await ctx.blocks.get(new Uint8Array(mine.note))));
  for (const [team, grant] of teams) {
    const half = await halfOf(ctx, toHex(team)).catch(() => undefined);
    if (half) return parseNote(await unseal(teamNoteKey(half), await ctx.blocks.get(new Uint8Array(grant.note))));
  }
  return undefined;
}

export const teamNoteKey = (teamHalf: Bytes): Bytes => derive(teamHalf, "team/note");

const parseNote = (bytes: Bytes): Note => JSON.parse(new TextDecoder().decode(bytes)) as Note;

async function readNote(ctx: Context, hash: Uint8Array): Promise<{ half: Bytes }> {
  const note = parseNote(await unlock(ctx.session.identity.boxes, await ctx.blocks.get(new Uint8Array(hash))));
  return { half: fromBase64Url(note.half) };
}

export const noteBytes = (note: Note): Bytes => new Uint8Array(new TextEncoder().encode(JSON.stringify(note)));

/** Changes to the unencrypted part of a document. */
export type EnvelopeChange = Partial<Pick<Envelope, "open" | "listing">>;

/**
 * Applies a change to the folder's newest version and puts the result on Stellar. If somebody else got there first, it
 * starts again from their version, so `edit` can run more than once.
 */
export async function change(ctx: Context, id: string, report: Report, edit: (contents: Contents) => void, envelopeChange: EnvelopeChange = {}): Promise<void> {
  for (let tries = 1; ; tries++) {
    const { view: seen, envelope, contents } = await open(ctx, id);
    edit(contents);
    const key = toHex(seen.key);
    const { open: forKeeper, listing } = { ...envelope, ...envelopeChange };
    const content = await writeDocument(ctx.blocks, {
      folder: id,
      version: seen.folder.version + 1,
      before: toHex(seen.folder.content),
      key,
      secret: await secretFor(ctx, id, seen, key, envelope),
      owner: await ownerBox(ctx, seen.owner),
      contents,
      ...(forKeeper && { open: forKeeper }),
      ...(listing && { listing }),
    });
    report({ label: "Encrypted document stored on IPFS", cid: toCid(content) });
    try {
      const args = driveInterface.args("commit", { by: ctx.session.account, id: fromHex(id, 32), version: seen.folder.version, content });
      const tx = await ctx.send({ contract: ctx.chain.network.drive, method: "commit", args, says: "Save a change to a folder." });
      report({ label: "Change recorded on Stellar", tx });
      remember(ctx, contents);
      return;
    } catch (error) {
      if (!(error instanceof DriveError) || error.contractCode !== STALE || tries === MAX_TRIES) throw error;
    }
  }
}

const ownerBox = (ctx: Context, owner: string): Promise<Bytes> =>
  owner === ctx.session.account ? Promise.resolve(ctx.session.identity.boxes.public) : ctx.boxKey(owner);

export interface NewFolder {
  files?: FileRecord[];
  folders?: ChildRecord[];
  /** Inside another folder: whether people who can open that one can open this one too. */
  follows?: boolean;
  /** Only for a folder that is never shared. Others leave this out, so that the keeper can let people in. */
  secret?: Bytes;
}

/** A folder's id and Half A are made here, so it can be listed in the folder above while Stellar still works on it. */
export const newRecord = (name: string, kind: FolderKind = "folder"): ChildRecord => ({
  id: toHex(random(32)),
  kind,
  name,
  half: toBase64Url(random(32)),
});

export async function makeFolder(ctx: Context, parent: string | null, child: ChildRecord, wanted: NewFolder, report: Report): Promise<void> {
  const { account, identity } = ctx.session;
  const { files = [], folders = [], follows = true } = wanted;
  const { id, kind, name, half } = child;
  const halfA = fromBase64Url(half);
  // The keeper hands out the first key while the folder isn't on Stellar yet. Afterwards it follows the folder's rules.
  const secret = wanted.secret ?? keeperHalf(ctx, id, FIRST_KEY).then((halfB) => joinHalves(halfA, halfB));
  const note = parent === null ? await ctx.blocks.put(await lockFor(identity.boxes.public, noteBytes({ half, name, kind }))) : undefined;
  const home: Home = note ? { tag: "Top", values: [account, note] } : { tag: "Inside", values: [fromHex(parent!, 32)] };
  const owner = parent === null ? account : (await view(ctx, parent)).owner;
  const contents: Contents = { name, kind, files, folders };
  const content = await writeDocument(ctx.blocks, {
    folder: id,
    version: 1,
    before: null,
    key: FIRST_KEY,
    secret: await secret,
    owner: await ownerBox(ctx, owner),
    contents,
  });
  report({ label: "Encrypted document stored on IPFS", cid: toCid(content) });
  const args = driveInterface.args("create", { by: account, id: fromHex(id, 32), home, follows, content });
  const tx = await ctx.send({ contract: ctx.chain.network.drive, method: "create", args, says: "Make a folder." });
  report({ label: "Folder made on Stellar", tx });
  ctx.halves.set(id, halfA);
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
  await ctx.receipts.run("Set up your drive", (report) => makeFolder(ctx, null, record, { secret: random(32) }, report));
}

export const homeId = (ctx: Context): string => toHex(ctx.session.identity.home.id);

export async function createFolder(ctx: Context, parent: string, child: ChildRecord, wanted: NewFolder = {}): Promise<Folder> {
  return ctx.receipts.run(`Make ${child.name}`, async (report) => {
    await Promise.all([
      makeFolder(ctx, parent === homeId(ctx) ? null : parent, child, wanted, report),
      change(ctx, parent, report, (contents) => void contents.folders.push(child)),
    ]);
    return toFolder(ctx, child.id, child, await view(ctx, child.id));
  });
}

export async function page(ctx: Context, id: string): Promise<FolderPage> {
  const opened = await open(ctx, id);
  const { contents } = opened;
  const ids = contents.folders.map((child) => fromHex(child.id, 32));
  const views = ids.length > 0 ? await ctx.chain.drive("views", { ids, who: ctx.session.account }) : [];
  const byId = new Map(views.map(([key, seen]) => [toHex(key), seen]));
  const folders = contents.folders.flatMap((child) => {
    const seen = byId.get(child.id);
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
  const args = driveInterface.args("lock", { by: ctx.session.account, id: fromHex(id, 32) });
  const tx = await ctx.send({ contract: ctx.chain.network.drive, method: "lock", args, says: "Stop sharing a folder with anyone." });
  report({ label: "Everyone's access ended on Stellar", tx });
}

/** Takes a folder out of the one above, after its sharing has ended. */
export async function removeFolder(ctx: Context, { id, name, parent }: Folder): Promise<void> {
  await ctx.receipts.run(`Delete ${name}`, async (report) => {
    await lock(ctx, id, report);
    if (parent) await change(ctx, parent, report, (contents) => void (contents.folders = contents.folders.filter((child) => child.id !== id)));
  });
}
