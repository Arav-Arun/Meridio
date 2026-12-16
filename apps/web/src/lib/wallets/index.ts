import type { DeviceStore, OwnerKey, OwnerSigner } from "@meridio/core";
import { ethereumSigner } from "./ethereum.ts";
import { passkeySigner } from "./passkey.ts";
import { stellarSigner } from "./stellar.ts";

/** Which passkey or wallet this browser uses. Never holds the key itself. */
export type Saved =
  | { kind: "passkey"; credential: string }
  | { kind: "ethereum"; owner: string; wallet: string; name: string }
  | { kind: "stellar"; address: string };

export interface Connected {
  key: OwnerKey;
  saved: Saved;
}

/** A problem with a wallet, in words people can act on. */
export class WalletProblem extends Error {}

/** The person closed the prompt or said no. */
export class Dismissed extends Error {}

export const wasDismissed = (error: unknown): boolean =>
  error instanceof Dismissed || (error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "AbortError"));

/**
 * Wallets sign this once, and every encryption key comes from that signature. Anyone who gets it can read the files,
 * so the text says so.
 */
export const UNLOCK = `Open my Meridio files

Only sign this on ${location.host}. Anyone who has this signature can read your files.`;

const NAME = "wallet";

export async function rememberWallet(store: DeviceStore, saved: Saved): Promise<void> {
  await store.set(NAME, new TextEncoder().encode(JSON.stringify(saved)));
}

export const forgetWallet = (store: DeviceStore): Promise<void> => store.delete(NAME);

/** The passkey or wallet that this person signed in with here, for approvals a device can't give. */
export async function loadSigner(store: DeviceStore): Promise<OwnerSigner> {
  const bytes = await store.get(NAME);
  if (!bytes) throw new WalletProblem("Sign in again to approve this.");
  const saved = JSON.parse(new TextDecoder().decode(bytes)) as Saved;
  switch (saved.kind) {
    case "passkey":
      return passkeySigner(saved.credential);
    case "ethereum":
      return ethereumSigner(saved);
    case "stellar":
      return stellarSigner(saved.address);
  }
}
