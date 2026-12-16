import type { Bytes } from "../bytes.ts";
import type { Origin } from "../chain.ts";
import type { FolderKind, Listing } from "../document.ts";
import type { Owner, Signed } from "../generated/account.ts";
import type { Rule } from "../generated/drive.ts";

/** Encrypted storage on this device. */
export interface DeviceStore {
  get(key: string): Promise<Uint8Array | null>;
  set(key: string, value: Uint8Array): Promise<void>;
  delete(key: string): Promise<void>;
}

/** A passkey or wallet: the one kind of thing that can approve anything. */
export interface OwnerKey {
  /** Missing when a passkey comes back, because browsers don't say which key it is. */
  owner?: Owner;
  /** Picks the account's address. */
  origin: Origin;
  /** The same every time, on every device. For whoever made the account, all encryption keys come from it. */
  secret: Bytes;
  sign(payload: Bytes, says: string): Promise<Signed>;
}

/** Enough for an approval that only an owner can give. */
export type OwnerSigner = Pick<OwnerKey, "sign">;

export interface Me {
  account: string;
  name: string | null;
  /** How this person signs in. */
  owner: Owner["tag"];
}

export type RoleName = "viewer" | "editor" | "manager" | "owner";

export interface Person {
  account: string;
  name: string | null;
}

export interface Folder {
  id: string;
  name: string;
  kind: FolderKind;
  parent: string | null;
  role: RoleName | null;
  /** Unix time when this person's access ends. */
  until: number | null;
  owner: string;
  version: number;
  guarded: boolean;
  /** Whether the people of the folder above can open it too. */
  follows: boolean;
}

export interface FileEntry {
  id: string;
  folder: string;
  name: string;
  type: string;
  size: number;
  version: number;
  at: number;
  by: Person;
  /** Set once the file has been shared by itself. */
  alone: string | null;
}

export interface FolderPage {
  folder: Folder;
  folders: Folder[];
  files: FileEntry[];
}

export interface ShareTerms {
  role: Exclude<RoleName, "owner">;
  from?: number | null;
  until: number | null;
}

/** Someone who can open a folder: a person, a team, whoever has a link, our shop for programs, or a buyer, who can't be removed. */
export interface Member extends ShareTerms {
  /** What Stellar has for them: a one-time pass, a team's folder, or a buyer's account. */
  id: string;
  kind: "person" | "team" | "link" | "shop" | "buyer";
  label: string;
  /** Who they are, if the person looking may know. Stellar never says. */
  account?: string;
  state: "active" | "waiting" | "ended";
}

export interface Sale {
  price: bigint;
  token: string;
  days: number;
  payees: { to: string; percent: number }[];
  listing: Listing;
}

/** What a seller fills in. The number of files is counted from what's really there. */
export type NewSale = Omit<Sale, "listing"> & { listing: Pick<Listing, "title" | "about"> };

export interface AccessList {
  owner: Person;
  members: Member[];
  /** People who get in through the folder above. */
  above: { folder: string; members: Member[] } | null;
  rule: Rule;
  sale: Sale | null;
  nextOwner: Person | null;
}

export type Place = { folder: string; file?: string };

export interface Step {
  label: string;
  tx?: string;
  cid?: string;
}

/** What one action did, for the activity drawer. */
export interface Receipt {
  id: string;
  action: string;
  startedAt: number;
  steps: Step[];
  state: "working" | "done" | "failed";
}
