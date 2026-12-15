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
  type Envelope,
  fromBase64Url,
  fromHex,
  type KeyRequest,
  lockFor,
  Role,
  same,
  unlock,
  utf8,
} from "@meridio/core";

/** The drive contract's "there is no such folder". */
const NOT_FOUND = 1;
/** Before a folder is on Stellar, only whoever is making it knows its id. They get this one key and no other. */
const FIRST_KEY = "0".repeat(64);

/**
 * Guards one half of every folder's key. It never gets the other half, except for folders their owner opened to buyers
 * or to a rule. It keeps no list of who may have what: it asks Stellar each time, so access that ended there has ended
 * here as well. Nothing is stored, because every half can be made again from one secret.
 */
export class Keeper {
  private readonly chain: Pick<Chain, "drive" | "directory">;
  private readonly blocks: Pick<Blocks, "get">;
  private readonly secret: Bytes;
  private readonly boxes: BoxKeys;

  constructor(chain: Pick<Chain, "drive" | "directory">, blocks: Pick<Blocks, "get">, secret: Bytes) {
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

  private async otherHalf(folder: string, content: Bytes): Promise<Bytes | undefined> {
    const { open } = JSON.parse(new TextDecoder().decode(await this.blocks.get(content))) as Envelope;
    if (!open) return undefined;
    const opened = await unlock(this.boxes, fromBase64Url(open)).catch(() => undefined);
    // It names its folder, so nobody can copy another folder's half into their own and have us read it out.
    return opened && same(opened.slice(0, 32), fromHex(folder, 32)) ? opened.slice(32) : undefined;
  }

  private half(folder: string, key: string): Bytes {
    return new Uint8Array(createHmac("sha256", this.secret).update(utf8(`meridio/v1/half/${folder}/${key}`)).digest());
  }
}
