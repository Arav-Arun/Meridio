// The one way into a drive. Screens and the assistant both use this, so the assistant can't do anything a person can't.
// Each method hands over to the module that does the work, so this file reads as a list of everything Meridio can do.

import type { FolderKind } from "../document.ts";
import type { Rule } from "../generated/drive.ts";
import * as activity from "./activity.ts";
import * as assistant from "./assistant.ts";
import * as files from "./files.ts";
import * as folders from "./folders.ts";
import * as received from "./received.ts";
import * as session from "./session.ts";
import * as sharing from "./sharing.ts";
import * as tree from "./tree.ts";
import type { FileEntry, Folder, Member, OwnerKey, OwnerSigner, Person, Place, Receipt, Sale, ShareTerms } from "./types.ts";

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

  // Files
  upload = (folder: string, list: files.NewFile[], onProgress?: (file: number, done: number) => void) => files.upload(this.ctx, folder, list, onProgress);
  download = (file: FileEntry, onProgress?: (done: number) => void) => files.download(this.ctx, file, onProgress);
  versions = (file: FileEntry) => files.versions(this.ctx, file);
  restoreVersion = (file: FileEntry) => files.restoreVersion(this.ctx, file);
  renameFile = (file: FileEntry, name: string) => files.renameFile(this.ctx, file, name);
  deleteFiles = (folder: string, ids: string[]) => files.deleteFiles(this.ctx, folder, ids);
  move = (from: string, to: string, ids: string[]) => files.move(this.ctx, from, to, ids);
  planGroups = (from: string, wanted: { name: string; files: string[] }[]) => files.planGroups(this.ctx, from, wanted);
  organize = (from: string, groups: files.Group[]) => files.organize(this.ctx, from, groups);
  checkCopy = (file: FileEntry, copy: Blob) => files.checkCopy(this.ctx, file, copy);

  // Sharing. A single file is shared through a folder that holds only that file.
  findPerson = (who: string) => sharing.findPerson(this.ctx, who);
  share = async (place: Place, who: Person, terms: ShareTerms) => sharing.share(this.ctx, await this.shareable(place), who, terms);
  shareWithTeam = async (place: Place, team: string, terms: ShareTerms) => sharing.shareWithTeam(this.ctx, await this.shareable(place), team, terms);
  shareByLink = async (place: Place, terms: ShareTerms) => sharing.shareByLink(this.ctx, await this.shareable(place), terms);
  unshare = (id: string, members: Pick<Member, "id" | "kind">[]) => sharing.unshare(this.ctx, id, members);
  unshareEveryone = (id: string) => sharing.unshareEveryone(this.ctx, id);
  accessList = (id: string) => sharing.accessList(this.ctx, id);
  setRule = (id: string, rule: Rule) => sharing.setRule(this.ctx, id, rule);

  // Ownership and protection need the passkey or wallet itself.
  offerOwnership = (key: OwnerSigner, id: string, to: Person) => sharing.offerOwnership(this.ctx, key, id, to);
  acceptOwnership = (key: OwnerSigner, id: string) => received.accept(this.ctx, key, id);
  setGuard = (key: OwnerSigner, id: string, on: boolean) => sharing.setGuard(this.ctx, key, id, on);

  // Selling and buying
  sell = async (place: Place, sale: Sale) => {
    const id = await this.shareable(place);
    await sharing.sell(this.ctx, id, sale);
    return id;
  };
  stopSelling = (id: string) => sharing.stopSelling(this.ctx, id);
  forSale = (id: string) => received.forSale(this.ctx, id);
  buy = (key: OwnerSigner, quote: Pick<received.ForSale, "id" | "price" | "token" | "days">) => received.buy(this.ctx, key, quote);
  balance = (token: string) => this.ctx.chain.balance(token, this.ctx.session.account);
  topUp = () => this.ctx.api.topUp(this.ctx.session.account);

  // What others shared
  received = () => received.received(this.ctx);
  openLink = (link: string) => received.openLink(this.ctx, link);

  // The whole drive at once
  everything = () => tree.everything(this.ctx);
  sharedThings = async (branches?: tree.Branch[]) => tree.sharedThings(this.ctx, branches ?? (await this.everything()));

  // Seeing and checking what happened
  activity = (id: string) => activity.activity(this.ctx, id);
  onReceipt = (listener: (receipt: Receipt) => void) => this.ctx.receipts.on(listener);
  live = (ids: string[], changed: (what: string) => void) => this.ctx.api.live(this.ctx.session.account, ids, changed);

  /** Runs work with a key that can only do what was agreed to. See assistant.ts. */
  withAssistant = <T>(limit: assistant.Limit, work: (drive: Drive) => Promise<T>) =>
    assistant.withAssistant(this.ctx, limit, (ctx) => work(new Drive(ctx)));

  /** The folder that stands for a place. Making one for a file gives nobody access. */
  shareable = ({ folder, file }: Place): Promise<string> => (file ? files.aloneFolder(this.ctx, { folder, file }) : Promise.resolve(folder));
}

export type { ActivityRow, KeyRequest } from "./api.ts";
export type { Activity, ActivityEntry } from "./activity.ts";
export type { Limit } from "./assistant.ts";
export { DriveError, isDriveError, type DriveErrorCode } from "./errors.ts";
export type { Group, NewFile } from "./files.ts";
export type { ForSale, OpenedLink, Received } from "./received.ts";
export type { Branch, SharedThing } from "./tree.ts";
export * from "./types.ts";
