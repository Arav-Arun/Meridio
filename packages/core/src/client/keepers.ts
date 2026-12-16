import { type BoxKeys, unlock } from "../boxes.ts";
import { type Bytes, fromBase64Url, toBase64Url } from "../bytes.ts";
import type { Halves } from "../document.ts";
import { type Pass, passMessage } from "../identity.ts";
import { DriveError } from "./errors.ts";

/** Who somebody is in one folder: their own account, or the pass they were given for it. */
export interface Actor {
  account: string;
  boxes: BoxKeys;
  pass?: Pass;
}

/** What a keeper is asked. It answers with a box only `who` can open, so it doesn't matter who asks. */
export interface KeyRequest {
  who: string;
  /** The box key to lock the answer for. The keeper checks that it belongs to `who`. */
  boxes: string;
  /** A pass signs its box key. An account has the key's fingerprint on Stellar instead. */
  proof?: string;
  folder: string;
  key: string;
  /** The folder's other half, locked for this keeper. See `open` in document.ts. */
  open?: string;
}

/** `box` is missing when Stellar says no. */
export interface KeyAnswer {
  box?: string;
}

/** Two of them open a folder, so one can be down or lost. */
export const ENOUGH = 2;
const ANSWER_WITHIN_MS = 15_000;
/** How long a slow keeper may hold up a save. Without it, the folder opens with the other two until the next save. */
const PATIENCE_MS = 4_000;
const HALF = 32;

export interface Opened {
  halves: Halves;
  /** Half A, when the owner left it with the keepers for strangers. */
  halfA?: Bytes;
}

/** The services that each guard a part of every folder's key. They don't know each other, and none trusts our server. */
export class Keepers {
  private readonly urls: string[];
  private boxes: Promise<(Bytes | undefined)[]> | undefined;

  constructor(urls: string[]) {
    this.urls = urls;
  }

  get count(): number {
    return this.urls.length;
  }

  /** Asks them all at once. Returns as soon as two have answered, or waits a little for everyone if `all` is set. */
  async ask(actor: Actor, folder: string, key: string, { open, all = false }: { open?: string[]; all?: boolean } = {}): Promise<Opened> {
    const request = { who: actor.account, boxes: toBase64Url(actor.boxes.public), folder, key, ...(actor.pass && { proof: toBase64Url(actor.pass.signing.sign(passMessage(actor.boxes.public))) }) };
    const halves: Halves = new Map();
    let halfA: Bytes | undefined;
    let refused = 0;
    const asked = this.urls.map(async (url, i) => {
      const { box } = await post<KeyAnswer>(url, { ...request, ...(open?.[i] && { open: open[i] }) });
      if (!box) return void refused++;
      const opened = await unlock(actor.boxes, fromBase64Url(box));
      halves.set(i, opened.slice(0, HALF));
      if (opened.length > HALF) halfA = opened.slice(HALF);
    });
    const everyone = Promise.allSettled(asked);
    await new Promise<void>((resolve) => {
      void everyone.then(() => resolve());
      const onAnswer = () => {
        if (refused >= ENOUGH || (halves.size >= ENOUGH && !all)) resolve();
        else if (halves.size >= ENOUGH) setTimeout(resolve, PATIENCE_MS);
      };
      for (const one of asked) void one.then(onAnswer, () => undefined);
    });
    if (halves.size >= ENOUGH) return { halves: new Map(halves), ...(halfA && { halfA }) };
    if (refused >= ENOUGH) throw new DriveError("no-access");
    throw new DriveError("unavailable", "Two of the key services have to answer, and they didn't");
  }

  /** Each keeper's box key, in order. One that can't be reached is left out, as long as two are there. */
  async publicKeys(): Promise<(Bytes | undefined)[]> {
    this.boxes ??= Promise.all(this.urls.map((url) => get<{ boxes: string }>(url).then(({ boxes }) => fromBase64Url(boxes), () => undefined)));
    const boxes = await this.boxes;
    if (boxes.some((box) => !box)) this.boxes = undefined;
    if (boxes.filter(Boolean).length < ENOUGH) throw new DriveError("unavailable", "Two of the key services have to answer, and they didn't");
    return boxes;
  }
}

async function call<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
  if (!response.ok) throw new DriveError("unavailable", `A key service answered ${response.status}`);
  return (await response.json()) as T;
}
const get = <T>(url: string): Promise<T> => call(url, {});
const post = <T>(url: string, body: object): Promise<T> => call(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
