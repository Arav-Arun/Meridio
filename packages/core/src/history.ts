import { xdr } from "@stellar/stellar-sdk";
import { type Bytes, concat, fromHex, same, sha256 } from "./bytes.ts";
import { driveInterface } from "./chain.ts";
import type { Action, Entry } from "./generated/drive.ts";

// Mirrors contracts/drive/src/history.rs. The contract keeps one fingerprint for a folder's whole history, so a browser
// can replay the entries and tell whether one was changed, left out or added, whoever handed them over.

export async function fold(history: Uint8Array, next: Uint8Array): Promise<Bytes> {
  return sha256(concat(history, await sha256(next)));
}

export function readEntry(entry: string): Entry {
  return driveInterface.spec.scValToNative(xdr.ScVal.fromXDR(entry, "base64"), driveInterface.type("Entry"));
}

/** True when these are all of this folder's entries, in order, with nothing changed. */
export async function matches(id: string, entries: string[], folder: { entries: number; history: Uint8Array }): Promise<boolean> {
  let history: Bytes = fromHex(id, 32);
  for (const entry of entries) history = await fold(history, xdr.ScVal.fromXDR(entry, "base64").toXDR());
  return entries.length === folder.entries && same(history, folder.history);
}

/** What a guarded folder's second signature covers: this action, at this point in the folder's history. */
export const approvalMessage = (history: Uint8Array, action: Action): Promise<Bytes> =>
  fold(history, driveInterface.spec.nativeToScVal(action, driveInterface.type("Action")).toXDR());
