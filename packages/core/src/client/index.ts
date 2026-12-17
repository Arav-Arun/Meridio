// The one way into a drive. Screens and the assistant both use this, so the assistant can't do anything a person can't.
// Each method hands over to the module that does the work, so this file reads as a list of everything Meridio can do.

import type { FolderKind } from "../document.ts";
import type { Rule } from "../generated/drive.ts";
import * as activity from "./activity.ts";
import * as alone from "./alone.ts";
import * as assistant from "./assistant.ts";
import * as backup from "./backup.ts";
import * as files from "./files.ts";
import * as folders from "./folders.ts";
import * as live from "./live.ts";
import * as money from "./money.ts";
import * as moving from "./moving.ts";
import { offerFor } from "./offers.ts";
import * as owners from "./owners.ts";
import * as received from "./received.ts";
import * as session from "./session.ts";
import * as sharing from "./sharing.ts";
import * as tree from "./tree.ts";
import * as visiting from "./visiting.ts";
import type { FileEntry, Folder, Member, NewSale, OwnerKey, OwnerSigner, Person, Place, Receipt, ShareTerms } from "./types.ts";

export class Drive {
  private readonly ctx: session.Context;

  private constructor(ctx: session.Context) {
    this.ctx = ctx;
  }

  static connect(settings: session.Settings): Drive {
    return new Drive(new session.Context(settings));
  }

  get me() {
    return this.ctx.me;
  }
  get home() {
    return folders.homeId(this.ctx);
  }
  get network() {
    return this.ctx.chain.network;
  }

  // Signing in
  signIn = (key: OwnerKey) => session.signIn(this.ctx, key);
  restore = () => session.restore(this.ctx);
  signOut = () => session.signOut(this.ctx);
  devices = () => session.devices(this.ctx);
  revokeDevice = (owner: OwnerSigner, id: string) => session.revokeDevice(this.ctx, owner, id);
  /** The passkeys and wallets that can approve anything here. */
  owners = () => owners.owners(this.ctx);
  linkOwner = (current: OwnerSigner, added: OwnerKey) => owners.linkOwner(this.ctx, current, added);
  removeOwner = (current: OwnerSigner, owner: owners.OwnerInfo) => owners.removeOwner(this.ctx, current, owner);
  claimName = async (name: string) => {
    const [me] = await Promise.all([session.claimName(this.ctx, name), folders.ensureHome(this.ctx)]);
    return me;
  };
  nameTaken = async (name: string) => (await this.ctx.chain.directory("find", { name })) !== null;

  // Folders
  page = (id: string) => folders.page(this.ctx, id);
  createFolder = (parent: string, name: string, kind: FolderKind = "folder", follows = true) =>
    folders.createFolder(this.ctx, parent, folders.newRecord(name, kind), { follows });
  renameFolder = (id: string, name: string) => folders.rename(this.ctx, id, name);
  deleteFolder = (folder: Folder) => folders.removeFolder(this.ctx, folder);
  moveFolder = (folder: Folder, to: string) => moving.moveFolder(this.ctx, folder, to);
  /** What's in a folder that was shared, sold or offered by itself. */
  openInside = (id: string) => folders.openInside(this.ctx, id);

  // Files
  upload = (folder: string, list: files.NewFile[], onProgress?: (file: number, done: number) => void) => files.upload(this.ctx, folder, list, onProgress);
  download = (file: FileEntry, onProgress?: (done: number) => void) => files.download(this.ctx, file, onProgress);
  versions = (file: FileEntry) => files.versions(this.ctx, file);
  restoreVersion = (file: FileEntry) => files.restoreVersion(this.ctx, file);
  renameFile = (file: FileEntry, name: string) => files.renameFile(this.ctx, file, name);
  deleteFiles = (folder: string, ids: string[]) => files.deleteFiles(this.ctx, folder, ids);
  move = (from: string, to: string, ids: string[]) => moving.move(this.ctx, from, to, ids);
  planGroups = (from: string, wanted: { name: string; files: string[] }[]) => moving.planGroups(this.ctx, from, wanted);
  organize = (from: string, groups: moving.Group[]) => moving.organize(this.ctx, from, groups);
  checkCopy = (file: FileEntry, copy: Blob) => files.checkCopy(this.ctx, file, copy);

  // Sharing. A single file is shared through a folder that holds only that file.
  /** All of My drive in one encrypted file, and the key that opens it without Meridio. */
  backup = () => backup.backup(this.ctx);
  recoveryKey = () => backup.recoveryKey(this.ctx);
  findPerson = (who: string) => sharing.findPerson(this.ctx, who);
  share = (place: Place, who: Person, terms: ShareTerms) => sharing.share(this.ctx, place, who, terms);
  shareWithTeam = async (place: Place, team: string, terms: ShareTerms) => sharing.shareWithTeam(this.ctx, await this.shareable(place), team, terms);
  createLink = (place: Place, terms: ShareTerms) => sharing.createLink(this.ctx, place, terms);
  shareByLink = async (place: Place, terms: ShareTerms) => (await this.createLink(place, terms)).link;
  request = (what: string, who: Person, until: number | null) => sharing.request(this.ctx, what, who, until);
  changeEnd = (id: string, member: Member, until: number) => sharing.changeEnd(this.ctx, id, member, until);
  unshare = (id: string, members: Pick<Member, "id" | "kind">[]) => sharing.unshare(this.ctx, id, members);
  unshareEveryone = (id: string) => sharing.unshareEveryone(this.ctx, id);
  accessList = (id: string) => sharing.accessList(this.ctx, id);
  setRule = (id: string, rule: Rule) => sharing.setRule(this.ctx, id, rule);

  // Ownership and protection need the passkey or wallet itself.
  offerOwnership = (key: OwnerSigner, id: string, to: Person) => sharing.offerOwnership(this.ctx, key, id, to);
  acceptOwnership = (key: OwnerSigner, id: string) => received.accept(this.ctx, key, id);
  setGuard = (key: OwnerSigner, id: string, on: boolean) => sharing.setGuard(this.ctx, key, id, on);

  // Selling and buying
  sell = async (place: Place, sale: NewSale) => {
    const offer = offerFor(sale);
    const id = await this.shareable(place);
    await sharing.sell(this.ctx, id, offer, sale.listing);
    return id;
  };
  stopSelling = (id: string) => sharing.stopSelling(this.ctx, id);
  forSale = (id: string) => received.forSale(this.ctx, id);
  buy = (key: OwnerSigner, quote: received.ForSale) => received.buy(this.ctx, key, quote);
  send = (key: OwnerSigner, token: string, who: string, amount: bigint) => money.send(this.ctx, key, token, who, amount);
  balance = (token: string) => this.ctx.chain.balance(token, this.ctx.session.account);
  topUp = () => this.ctx.api.topUp(this.ctx.session.account);

  // What others shared
  received = () => received.received(this.ctx);
  openLink = (link: string) => visiting.openLink(this.ctx, link);

  // The whole drive at once
  everything = () => tree.everything(this.ctx);
  /** One folder and everything in it. */
  inside = (id: string) => tree.walk(this.ctx, id);
  sharedThings = async (branches?: tree.Branch[]) => tree.sharedThings(this.ctx, branches ?? (await this.everything()));

  // Seeing and checking what happened
  activity = (id: string) => activity.activity(this.ctx, id);
  onReceipt = (listener: (receipt: Receipt) => void) => this.ctx.receipts.on(listener);
  /** Calls back when one of these folders changed, or when somebody shared something with this person or took it back. */
  live = (ids: string[], changed: () => void) => live.watch(this.ctx, ids, changed);

  /** Runs work with a key that can only do what was agreed to. See assistant.ts. */
  withAssistant = <T>(limit: assistant.Limit, work: (drive: Drive) => Promise<T>) =>
    assistant.withAssistant(this.ctx, limit, (ctx) => work(new Drive(ctx)));

  /** The folder that stands for a place. Making one for a file gives nobody access. */
  shareable = ({ folder, file }: Place): Promise<string> => (file ? alone.aloneFolder(this.ctx, { folder, file }) : Promise.resolve(folder));
  /** The id `shareable` will give, known before it's made. */
  shareableId = async ({ folder, file }: Place): Promise<string> => (file ? (await alone.standIn(this.ctx, { folder, file })).id : folder);
}

export type { ActivityRow, ShareRow } from "./api.ts";
export { sharingOf, viewAs } from "./actors.ts";
export { type Actor, type KeyAnswer, type KeyRequest, Keepers } from "./keepers.ts";
export { rescue, type Rescued, type RescuedFile } from "./backup.ts";
export { A_LINK, makePass, passesIn, THE_SHOP } from "./passes.ts";
export { canChangeEnd } from "./sharing.ts";
export { type FoundFile, type LinkFile, type OpenedLink, openTree, type Reader } from "./visiting.ts";
export type { Activity, ActivityEntry } from "./activity.ts";
export type { Limit } from "./assistant.ts";
export { DriveError, isDriveError, type DriveErrorCode } from "./errors.ts";
export type { NewFile } from "./files.ts";
export type { Group } from "./moving.ts";
export type { OwnerInfo } from "./owners.ts";
export type { ForSale, Received } from "./received.ts";
export type { Branch, SharedThing } from "./tree.ts";
export * from "./types.ts";
