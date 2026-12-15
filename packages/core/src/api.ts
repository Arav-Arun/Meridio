import { type Call, permit, type Payer } from "./account.ts";
import type { Network } from "./rules.ts";

/** A refusal from Meridio or Stellar. `code` says why; the app turns it into words. */
export class MeridioError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** Sends a body with progress. Browsers only report upload progress through XMLHttpRequest. */
export type Upload = (url: string, body: Blob, onProgress: (done: number) => void) => Promise<Response>;

/** How long a signed permission stays usable unless its call needs longer: about five minutes. */
const PERMIT_LEDGERS = 60;

const plainUpload: Upload = (url, body) => fetch(url, { method: "POST", body });

/** Talks to the Meridio server. */
export class Api {
  private readonly upload: Upload;
  private readonly url: string;
  private readonly network: Network;

  constructor(url: string, network: Network, upload: Upload = plainUpload) {
    this.url = url;
    this.network = network;
    this.upload = upload;
  }

  async get<T>(path: string, signal?: AbortSignal): Promise<T> {
    return answer(await fetch(this.url + path, signal ? { signal } : {}));
  }

  async post<T>(path: string, body: unknown): Promise<T> {
    return answer(
      await fetch(this.url + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  }

  async store(blob: Blob, onProgress: (done: number) => void): Promise<string> {
    return (await answer<{ id: string }>(await this.upload(`${this.url}/blobs`, blob, onProgress))).id;
  }

  /** Returns the whole response. Holding only its body lets some runtimes drop the download halfway. */
  async download(blob: string): Promise<Response> {
    return checked(await fetch(`${this.url}/blobs/${blob}`));
  }

  /** Asks `payer` to sign one call. */
  async permit(payer: Payer, call: Call, lastsLedgers = PERMIT_LEDGERS): Promise<string> {
    const { ledger } = await this.get<{ ledger: number }>("/ledger");
    return permit(this.network, payer, call, ledger + lastsLedgers);
  }
}

async function checked(response: Response): Promise<Response> {
  if (response.ok) return response;
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  throw new MeridioError(body.error ?? "unavailable");
}

async function answer<T>(response: Response): Promise<T> {
  const ok = await checked(response);
  return (ok.status === 204 ? undefined : await ok.json()) as T;
}

export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}
