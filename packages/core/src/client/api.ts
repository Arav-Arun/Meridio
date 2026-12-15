import { type Bytes, fromBase64Url, toBase64, toBase64Url, toHex } from "../bytes.ts";
import type { Call } from "../chain.ts";
import type { Owner } from "../generated/account.ts";
import { type LinkKeys, linkMessage } from "../identity.ts";
import { DriveError, type DriveErrorCode } from "./errors.ts";

export interface KeyRequest {
  folder: string;
  key: string;
}

/** One line of a folder's history, as the contract published it. */
export interface ActivityRow {
  folder: string;
  number: number;
  entry: string;
  tx: string;
}

interface Refusal {
  error: DriveErrorCode;
  detail?: string;
  contract?: string;
  code?: number;
}

/** Our server. It relays, keeps Half B and remembers history. It never sees a name, a file or a whole key. */
export class Api {
  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  async createAccount(salt: Bytes, owner: Owner, device?: { id: Bytes; until: bigint }): Promise<void> {
    const first = device && { id: toHex(device.id), until: Number(device.until) };
    await this.ask("/accounts", { salt: toHex(salt), kind: owner.tag, key: toHex(owner.values[0]), device: first });
  }

  /** Sends a signed call. Meridio pays the fee. */
  async relay(call: Call, auth: string[]): Promise<string> {
    const args = call.args.map((arg) => toBase64(arg.toXDR() as Bytes));
    const { tx } = await this.ask<{ tx: string }>("/relay", { contract: call.contract, method: call.method, args, auth });
    return tx;
  }

  /** Asks the keeper for its halves. The answer is locked for `who`, so it doesn't matter who asks. */
  async halves(who: string, wanted: KeyRequest[], link?: LinkKeys): Promise<Bytes[]> {
    const proof = link && {
      boxes: toBase64Url(link.boxes.public),
      signature: toBase64Url(link.signing.sign(linkMessage(link.boxes.public))),
    };
    const { boxes } = await this.ask<{ boxes: string[] }>("/keys", { who, wanted, ...(proof && { link: proof }) });
    return boxes.map(fromBase64Url);
  }

  async keeper(): Promise<Bytes> {
    return fromBase64Url((await this.ask<{ boxes: string }>("/keeper")).boxes);
  }

  async activity(folder: string): Promise<ActivityRow[]> {
    return (await this.ask<{ rows: ActivityRow[] }>(`/activity/${folder}`)).rows;
  }

  /** Folders that name this account or one of these teams. Stellar is asked before any of them is shown. */
  async sharedWith(account: string, teams: string[] = []): Promise<string[]> {
    return (await this.ask<{ folders: string[] }>(`/shared/${account}?teams=${teams.join(",")}`)).folders;
  }

  async topUp(account: string): Promise<void> {
    await this.ask(`/top-up/${account}`, {});
  }

  /** Calls back with a folder that changed, or with the account when somebody shared something. Returns a way to stop. */
  live(account: string, folders: string[], changed: (what: string) => void): () => void {
    const source = new EventSource(`${this.url}/live?account=${account}&folders=${folders.join(",")}`);
    source.onmessage = (event) => changed(event.data as string);
    // The browser reconnects by itself. Anything could have happened while the line was down.
    let wasDown = false;
    source.onerror = () => void (wasDown = true);
    source.onopen = () => {
      if (wasDown) changed(account);
      wasDown = false;
    };
    return () => source.close();
  }

  private async ask<T>(path: string, body?: object): Promise<T> {
    const init = body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
    const response = await fetch(this.url + path, init).catch((error: unknown) => {
      throw new DriveError("offline", String(error));
    });
    const answer = (await response.json().catch(() => ({ error: "unavailable" }))) as T & Refusal;
    if (!response.ok) throw new DriveError(answer.error, answer.detail, answer.code);
    return answer;
  }
}
