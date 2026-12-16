import { type Bytes, fromBase64Url, toBase64, toHex } from "../bytes.ts";
import type { Call } from "../chain.ts";
import type { Owner } from "../generated/account.ts";
import { DriveError, type DriveErrorCode } from "./errors.ts";

/** One line of a folder's history, as the contract published it. */
export interface ActivityRow {
  folder: string;
  number: number;
  entry: string;
  tx: string;
}

/** Something that was shared: with a pass, whose note comes along, with a team, or openly with an account. */
export interface ShareRow {
  folder: string;
  who?: string;
  team?: string;
  note?: string;
}

interface Refusal {
  error: DriveErrorCode;
  detail?: string;
  contract?: string;
  code?: number;
}

/** Our server. It relays, stores blocks and remembers what Stellar announced. It is never told who is asking for what. */
export class Api {
  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  async createAccount(owner: Owner, passkey?: { seed: Uint8Array; device: Bytes; until: bigint }): Promise<void> {
    const extra = passkey && { seed: toHex(passkey.seed), device: toHex(passkey.device), until: Number(passkey.until) };
    await this.ask("/accounts", { kind: owner.tag, key: toHex(owner.values[0]), passkey: extra });
  }

  /** Sends a signed call. Meridio pays the fee. */
  async relay(call: Call, auth: string[]): Promise<string> {
    const args = call.args.map((arg) => toBase64(arg.toXDR() as Bytes));
    const { tx } = await this.ask<{ tx: string }>("/relay", { contract: call.contract, method: call.method, args, auth });
    return tx;
  }

  /** Puts a pass on Stellar as an account, which it needs before it can change anything. Looking needs none. */
  async openAccount(pass: string, folder: string): Promise<void> {
    await this.ask(`/passes/${pass}`, { folder });
  }

  /** The key of the shop, which opens folders for programs that buy them. */
  async shop(): Promise<Bytes> {
    return fromBase64Url((await this.ask<{ boxes: string }>("/shop")).boxes);
  }

  async activity(folder: string): Promise<ActivityRow[]> {
    return (await this.ask<{ rows: ActivityRow[] }>(`/activity/${folder}`)).rows;
  }

  /** Everything anybody shared after row `after`. The same for everyone who asks. */
  async shares(after: number): Promise<{ rows: ShareRow[]; next: number }> {
    return this.ask(`/shares?after=${after}`);
  }

  async topUp(account: string): Promise<void> {
    await this.ask(`/top-up/${account}`, {});
  }

  /**
   * Calls back with every folder that changes, whoever it belongs to, so the server can't tell which ones matter here.
   * `undefined` means that some changes may have been missed. Returns a way to stop.
   */
  live(changed: (folder?: string) => void): () => void {
    const source = new EventSource(`${this.url}/live`);
    source.onmessage = (event) => changed(event.data as string);
    // The browser reconnects by itself. Anything could have happened while the line was down.
    let wasDown = false;
    source.onerror = () => void (wasDown = true);
    source.onopen = () => {
      if (wasDown) changed();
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
