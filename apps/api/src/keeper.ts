import { createHmac } from "node:crypto";
import {
  BOX_KEY_LENGTH,
  type BoxKeys,
  boxKeys,
  type Bytes,
  type Blocks,
  type Chain,
  concat,
  ContractRefused,
  type FileVersion,
  fromBase64Url,
  fromHex,
  joinHalves,
  type KeyRequest,
  lockFor,
  readContents,
  readEnvelope,
  Role,
  same,
  toHex,
  unlock,
  utf8,
} from "@meridio/core";

/** The drive contract's "there is no such folder". */
const NOT_FOUND = 1;
/** Before a folder is on Stellar, only whoever is making it knows its id. They get this one key and no other. */
const FIRST_KEY = "0".repeat(64);

export interface SoldFile {
  id: string;
  /** Names of the folders it's in, below the one that was sold. */
  path: string[];
  latest: FileVersion;
}

/**
 * Guards one half of every folder's key. It never gets the other half, except for folders their owner opened to buyers
 * or to a rule. It keeps no list of who may have what: it asks Stellar each time, so access that ended there has ended
 * here as well. Nothing is stored, because every half can be made again from one secret.
 */
export class Keeper {
  private readonly chain: Pick<Chain, "drive" | "directory" | "network">;
  private readonly blocks: Pick<Blocks, "get">;
  private readonly secret: Bytes;
  private readonly boxes: BoxKeys;

  constructor(chain: Pick<Chain, "drive" | "directory" | "network">, blocks: Pick<Blocks, "get">, secret: Bytes) {
    this.chain = chain;
    this.blocks = blocks;
    this.secret = secret;
    this.boxes = boxKeys(this.half("boxes", ""));
  }

  get publicKey(): Bytes {
    return this.boxes.public;
  }

  /** The box key this account put on Stellar. Whatever we lock with it, only they can open. */
  async boxOf(account: string): Promise<Bytes | undefined> {
    const profile = await this.chain.directory("profile", { account });
    return profile ? this.blocks.get(new Uint8Array(profile.keys)) : undefined;
  }

  /** Locks the half for `who`, or gives nothing if Stellar says they may not open the folder. */
  async release(who: string, box: Bytes, { folder, key }: KeyRequest): Promise<Bytes | undefined> {
    if (box.length !== BOX_KEY_LENGTH) return undefined;
    const half = this.half(folder, key);
    const view = await this.chain.drive("view", { id: fromHex(folder, 32), who }).catch((error: unknown) => {
      if (error instanceof ContractRefused && error.code === NOT_FOUND) return null;
      throw error;
    });
    if (!view) return key === FIRST_KEY ? lockFor(box, half) : undefined;
    if (view.access.role === Role.None) return undefined;
    const other = await this.otherHalf(folder, new Uint8Array(view.folder.content));
    return lockFor(box, other ? concat(half, other) : half);
  }

  /**
   * Opens a sold folder for a program that pays over x402, since it has no Meridio keys to open it with. This only works
   * where the owner left both halves here by putting the folder up for sale. `buyer` needs access on Stellar like
   * anyone else. Without one, the folder has to be for sale right now.
   */
  async openSold(folder: string, buyer?: string): Promise<SoldFile[] | undefined> {
    const id = fromHex(folder, 32);
    const [view, sharing] = await Promise.all([this.chain.drive("view", { id, who: buyer ?? this.chain.network.drive }), this.chain.drive("sharing", { id })]);
    if (buyer ? view.access.role === Role.None : sharing.offer.length === 0) return undefined;
    const content = new Uint8Array(view.folder.content);
    const half = await this.otherHalf(folder, content);
    return half && this.filesIn(folder, content, half, []);
  }

  private async filesIn(folder: string, content: Bytes, half: Bytes, path: string[]): Promise<SoldFile[]> {
    const envelope = await readEnvelope(this.blocks, content, folder);
    const { files, folders } = await readContents(envelope, joinHalves(half, this.half(folder, envelope.key)));
    const inside = await Promise.all(
      folders.map(async (child) => {
        const { home, follows, content: below } = (await this.chain.drive("view", { id: fromHex(child.id, 32), who: this.chain.network.drive })).folder;
        // Anyone can list a folder they once saw in one of their own, so Stellar has to agree that it belongs here.
        const belongs = follows && home.tag === "Inside" && toHex(home.values[0]) === folder;
        return belongs ? this.filesIn(child.id, new Uint8Array(below), fromBase64Url(child.half), [...path, child.name]) : [];
      }),
    );
    return [...files.map(({ id, versions }) => ({ id, path, latest: versions.at(-1)! })), ...inside.flat()];
  }

  private async otherHalf(folder: string, content: Bytes): Promise<Bytes | undefined> {
    const { open } = await readEnvelope(this.blocks, content, folder);
    if (!open) return undefined;
    const opened = await unlock(this.boxes, fromBase64Url(open)).catch(() => undefined);
    // It names its folder, so nobody can copy another folder's half into their own and have us read it out.
    return opened && same(opened.slice(0, 32), fromHex(folder, 32)) ? opened.slice(32) : undefined;
  }

  private half(folder: string, key: string): Bytes {
    return new Uint8Array(createHmac("sha256", this.secret).update(utf8(`meridio/v1/half/${folder}/${key}`)).digest());
  }
}
