import { payment, type Payer, transfer } from "./account.ts";
import { Api, MeridioError, pause, type Upload } from "./api.ts";
import { type Bytes, concat, fromBase64Url, fromHex, random, sha256, toBase64Url, toHex } from "./bytes.ts";
import { type BoxKeys, boxKeys, openFrom, sealTo } from "./crypto.ts";
import { Deals } from "./deals.ts";
import { type OpenedEnvelope, readEnvelope, writeEnvelope } from "./envelope.ts";
import { type Progress, type Stored, storeFiles, unlockFiles } from "./files.ts";
import { passKeys, type PassKeys, readPass, signer } from "./pass.ts";
import { messages, type Network, type Rules } from "./rules.ts";

export interface ShareOptions {
  note?: string;
  from?: string;
  preview?: string;
  /** Seconds since 1970. */
  endsAt: number;
  opens: number;
  sale?: Price;
}

/** Amounts are in stroops: ten million make 1 XLM. */
export interface Price {
  price: bigint;
  seller: string;
}

/** A passkey account. `salt` is stored inside the passkey, so any device that has the passkey can find the account. */
export interface Account {
  address: string;
  balance: bigint;
}

/** What the sender keeps on their own device to follow or cancel a share. */
export interface SentPass {
  id: string;
  secret: string;
  creatorSeed: string;
}

export type PassState =
  | { state: "unknown" }
  | { state: "ready" | "used" | "ended"; endsAt: number; opensLeft: number; price?: string; envelope?: string };

export interface Incoming {
  pass: PassKeys;
  state: "ready" | "used" | "ended";
  endsAt: number;
  price?: bigint;
  envelope?: OpenedEnvelope;
}

export interface Opened {
  files: File[];
  tx?: string;
}

/** Something posted to this device. No `secret` means it wasn't a real pass. */
export interface Received {
  at: number;
  secret?: string;
}

export class Meridio {
  readonly deals: Deals;
  private readonly api: Api;
  private readonly network: Network;

  constructor(url: string, network: Network, upload?: Upload) {
    this.api = new Api(url, network, upload);
    this.network = network;
    this.deals = new Deals(this.api, network);
  }

  /** Makes a pass straight away, so its code can be on screen while the files are still uploading. */
  newPass(): { pass: PassKeys; sent: SentPass } {
    const pass = passKeys();
    return { pass, sent: { id: toHex(pass.claim.public), secret: toBase64Url(pass.secret), creatorSeed: toHex(random(32)) } };
  }

  store(files: File[], onProgress?: (progress: Progress) => void): Promise<Stored> {
    return storeFiles(this.api, files, onProgress);
  }

  /** Puts the rules on Stellar. From here on, the pass can be opened. */
  async publish(sent: SentPass, stored: Stored, options: ShareOptions): Promise<{ tx: string }> {
    const pass = passKeys(fromBase64Url(sent.secret));
    const creator = signer(fromHex(sent.creatorSeed, 32));
    const halfB = random(32);
    const { endsAt, opens, sale, ...words } = options;
    const envelope = await writeEnvelope(pass, halfB, stored.blob, stored.key, { files: stored.files, ...words });
    const rules: Rules = {
      content: await sha256(envelope),
      creator: creator.public,
      endsAt,
      lock: await sha256(halfB),
      opensLeft: opens,
      ...(sale && { sale: { ...sale, token: this.network.token } }),
    };
    const message = await messages.create(this.network, pass.claim.public, rules);
    return this.api.post(`/passes/${sent.id}`, {
      envelope: toBase64Url(envelope),
      halfB: toHex(halfB),
      creator: toHex(rules.creator),
      endsAt,
      opens,
      ...(sale && { sale: { price: String(sale.price), seller: sale.seller } }),
      creatorSig: toHex(creator.sign(message)),
      passSig: toHex(pass.claim.sign(message)),
    });
  }

  /** Reads what a pass offers without using up an open. Waits while the sender is still uploading. */
  async look(code: string, signal?: AbortSignal): Promise<Incoming> {
    const pass = readPass(code);
    for (;;) {
      const found = await this.api.get<PassState>(`/passes/${toHex(pass.claim.public)}?wait`, signal);
      if (found.state === "unknown") {
        // The server already waited. Pause briefly so a misbehaving one can't make us spin.
        await pause(500, signal);
        continue;
      }
      return {
        pass,
        state: found.state,
        endsAt: found.endsAt,
        ...(found.price && { price: BigInt(found.price) }),
        ...(found.envelope && { envelope: await readEnvelope(pass, fromBase64Url(found.envelope)) }),
      };
    }
  }

  /**
   * Records the open on Stellar and downloads at the same time, then joins the halves. A file with a price needs
   * a `payer`, unless this device already paid for it.
   */
  async open(incoming: Incoming, reader = boxKeys(), payer?: Payer): Promise<Opened> {
    const { pass, envelope, price } = incoming;
    if (!envelope) throw new MeridioError("not-found");
    const id = pass.claim.public;
    const passSig = pass.claim.sign(await messages.open(this.network, id, reader.public));
    const proof = { reader: toHex(reader.public), sig: toHex(passSig) };

    const download = this.api.download(envelope.blob);
    download.catch(() => undefined); // A refused open matters more than the download it interrupts.
    let paid = {};
    if (price !== undefined && payer) {
      const call = payment(this.network, { id, reader: reader.public, passSig, buyer: payer.address, price });
      paid = { buyer: payer.address, auth: await this.api.permit(payer, call) };
    }
    const { half, tx } = await this.api.post<{ half: string; tx?: string }>(`/passes/${toHex(id)}/open`, { ...proof, ...paid });
    const fileKey = await envelope.fileKey(await openFrom(reader, fromBase64Url(half)));

    return { files: await unlockFiles(await download, fileKey, envelope.about.files), ...(tx && { tx }) };
  }

  async cancel(sent: SentPass): Promise<void> {
    const creator = signer(fromHex(sent.creatorSeed, 32));
    const message = await messages.cancel(this.network, fromHex(sent.id, 32));
    await this.api.post(`/passes/${sent.id}/cancel`, { sig: toHex(creator.sign(message)) });
  }

  status(id: string, signal?: AbortSignal): Promise<PassState> {
    return this.api.get(`/passes/${id}`, signal);
  }

  /** Resolves when someone opens the pass, or after a short wait. `null` means the pass is gone. */
  async opensLeft(id: string, before: number, signal?: AbortSignal): Promise<number | null> {
    return (await this.api.get<{ opensLeft: number | null }>(`/passes/${id}/opened?left=${before}`, signal)).opensLeft;
  }

  /** Hands a pass to the device behind a "receive" code or request link. */
  async handTo(device: Bytes, secret: Bytes): Promise<void> {
    await this.api.post(`/rooms/${await roomId(device)}`, { note: toBase64Url(await sealTo(device, secret)) });
  }

  /**
   * Passes handed to this device, oldest first. With `after`, waits a while for one newer than that. Notes stay on the
   * server for a week, so a request link works while this device is off.
   */
  async received(device: BoxKeys, after = 0, signal?: AbortSignal): Promise<Received[]> {
    const { notes } = await this.api.get<{ notes: { at: number; note: string }[] }>(`/rooms/${await roomId(device.public)}?after=${after}`, signal);
    const opened = await Promise.all(
      notes.map(async ({ at, note }) => {
        // Anyone with the link can post here, so skip notes that weren't locked to this device.
        const secret = await openFrom(device, fromBase64Url(note)).catch(() => undefined);
        return secret?.length === 32 ? { at, secret: toBase64Url(secret) } : { at };
      }),
    );
    return opened;
  }

  /** Puts a new passkey account on Stellar. `key` is the passkey's public key. */
  async createAccount(salt: Bytes, key: Bytes): Promise<Account> {
    return readAccount(await this.api.post(`/accounts/${toHex(salt)}`, { key: toHex(key) }));
  }

  async account(salt: Bytes): Promise<Account> {
    return readAccount(await this.api.get(`/accounts/${toHex(salt)}`));
  }

  async balance(address: string): Promise<bigint> {
    return readAccount(await this.api.get(`/balances/${address}`)).balance;
  }

  /** Adds free test XLM. Only exists on the test network. */
  async topUp(address: string): Promise<bigint> {
    return readAccount(await this.api.post(`/balances/${address}/top-up`, {})).balance;
  }

  /** Returns what is left. */
  async sendMoney(from: Payer, to: string, amount: bigint): Promise<bigint> {
    const auth = await this.api.permit(from, transfer(this.network, from.address, to, amount));
    return readAccount(await this.api.post(`/balances/${from.address}/send`, { to, amount: String(amount), auth })).balance;
  }
}

const readAccount = ({ address, balance }: { address: string; balance: string }): Account => ({ address, balance: BigInt(balance) });

/** Rooms are named by a fingerprint, so the server never learns the device's key. */
const roomId = async (device: Bytes): Promise<string> => toHex(await sha256(concat(device, new Uint8Array(1))));
