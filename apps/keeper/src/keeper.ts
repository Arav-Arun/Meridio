import {
  BOX_KEY_LENGTH,
  type BoxKeys,
  boxKeys,
  type Bytes,
  Chain,
  concat,
  ContractRefused,
  fromBase64Url,
  fromHex,
  isAddress,
  type KeyAnswer,
  type KeyRequest,
  lockFor,
  type Network,
  passMessage,
  Role,
  same,
  sha256,
  toBase64Url,
  toHex,
  unlock,
  utf8,
} from "@meridio/core";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 as hash } from "@noble/hashes/sha2.js";
import { Keypair, StrKey } from "@stellar/stellar-sdk";

/** The drive contract's "there is no such folder". */
const NOT_FOUND = 1;
/** Before a folder is on Stellar, only whoever is making it knows its id. They get its first key and no other. */
const FIRST_KEY = "0".repeat(64);
const MAX_REQUEST = 16 * 1024;
/** Answers are locked for one person and questions name nobody, so any website may ask. */
const HEADERS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-max-age": "86400", "cache-control": "no-store" };

type AskStellar = Pick<Chain, "drive" | "directory">;

class BadRequest extends Error {}

/**
 * Guards a part of every folder's key and hands it to whoever Stellar lets in. It takes two keepers to open anything.
 * One keeps nothing but a secret: no list of people, no files, no log. It asks Stellar each time, so access that ended
 * there has ended here too. That's why anybody can run one anywhere, and why none of them has to trust our server.
 */
export class Keeper {
  private readonly stellar: AskStellar;
  private readonly secret: Bytes;
  private readonly boxes: BoxKeys;

  constructor(network: Network, secret: Bytes, stellar: AskStellar = new Chain(network)) {
    this.stellar = stellar;
    this.secret = secret;
    this.boxes = boxKeys(this.make("boxes"));
  }

  get publicKey(): Bytes {
    return this.boxes.public;
  }

  /** The whole service: GET tells its box key, POST asks for a half. */
  async fetch(request: Request): Promise<Response> {
    const answer = (body: object, status = 200) => Response.json(body, { status, headers: HEADERS });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
    if (request.method === "GET") return answer({ boxes: toBase64Url(this.publicKey) });
    if (request.method !== "POST") return answer({ error: "bad-request" }, 405);
    try {
      const text = await request.text();
      if (text.length > MAX_REQUEST) throw new BadRequest();
      return answer(await this.release(JSON.parse(text) as KeyRequest));
    } catch (error) {
      if (error instanceof BadRequest || error instanceof SyntaxError) return answer({ error: "bad-request" }, 400);
      console.error(error);
      return answer({ error: "unavailable" }, 503);
    }
  }

  /** Locks the half for `who`, or gives nothing if Stellar says they may not open the folder. */
  async release(request: KeyRequest): Promise<KeyAnswer> {
    const { who, boxes, proof, folder, key, open } = read(request);
    if (!(await this.belongs(boxes, who, proof))) return {};
    const view = await this.stellar.drive("view", { id: fromHex(folder, 32), who }).catch((error: unknown) => {
      if (error instanceof ContractRefused && error.code === NOT_FOUND) return null;
      throw error;
    });
    // Names of later keys can be worked out early, so asking for one now would outlast somebody's access. They only get
    // the key that the folder's document is locked with, and the one that its next document needs.
    const keys = view ? [view.folder.lock, view.key].map(toHex) : [FIRST_KEY];
    if (view?.access.role === Role.None || !keys.includes(key)) return {};
    const half = this.make(`half/${folder}/${key}`);
    const other = open && (await this.otherHalf(folder, open));
    return { box: toBase64Url(await lockFor(boxes, other ? concat(half, other) : half)) };
  }

  /** Whether this box key is really theirs. Otherwise anyone could have somebody else's half locked for themselves. */
  private async belongs(boxes: Bytes, who: string, proof?: Bytes): Promise<boolean> {
    if (StrKey.isValidEd25519PublicKey(who)) return proof !== undefined && Keypair.fromPublicKey(who).verify(Buffer.from(passMessage(boxes)), Buffer.from(proof));
    const profile = await this.stellar.directory("profile", { account: who });
    return profile !== null && same(profile.keys, await sha256(boxes));
  }

  /** What the owner left here for strangers. It names its folder, so nobody can have us read out another folder's. */
  private async otherHalf(folder: string, open: Bytes): Promise<Bytes | undefined> {
    const opened = await unlock(this.boxes, open).catch(() => undefined);
    return opened && same(opened.slice(0, 32), fromHex(folder, 32)) ? opened.slice(32) : undefined;
  }

  /** Nothing is stored, because everything can be made again from one secret. */
  private make(what: string): Bytes {
    return new Uint8Array(hmac(hash, this.secret, utf8(`meridio/v2/${what}`)));
  }
}

function read(request: KeyRequest) {
  try {
    const { who, boxes, proof, folder, key, open } = request;
    if (!isAddress(who)) throw new Error("Not an address");
    const box = fromBase64Url(boxes);
    if (box.length !== BOX_KEY_LENGTH) throw new Error("Not a box key");
    fromHex(folder, 32);
    fromHex(key, 32);
    return { who, boxes: box, folder, key, ...(proof && { proof: fromBase64Url(proof) }), ...(open && { open: fromBase64Url(open) }) };
  } catch {
    throw new BadRequest();
  }
}
