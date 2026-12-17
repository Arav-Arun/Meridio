import { ContractRefused, type DriveErrorCode, isDriveError } from "@meridio/core";
import { WalletProblem } from "./wallets/index.ts";

export interface Problem {
  title: string;
  detail: string;
}

const PROBLEMS: Record<DriveErrorCode, Problem> = {
  offline: { title: "Meridio can’t be reached", detail: "Check your connection and try again." },
  unavailable: { title: "Stellar or Meridio is busy", detail: "Check your activity before trying again." },
  "bad-request": { title: "That didn’t look right", detail: "Check what you typed and try again." },
  "slow-down": { title: "Too many requests", detail: "Wait a minute and try again." },
  "too-large": { title: "That file is too large", detail: "Files can be up to 256 MB." },
  "storage-full": { title: "Meridio’s storage is full", detail: "Your file wasn’t saved. Everything already stored still works." },
  "key-refused": { title: "Your account turned this key down", detail: "It has ended, or it may not do this. Sign out, then sign in again to get a new one." },
  refused: { title: "Stellar refused this", detail: "Your access may have changed. Reload the folder and try again." },
  stale: { title: "Something changed while you were looking", detail: "Check it again and retry." },
  "no-access": { title: "You can’t open this", detail: "It isn’t shared with you, or your access ended. Ask its owner." },
  "not-yours": { title: "The assistant can only change your own folders", detail: "This one belongs to somebody else. You can still change it yourself." },
  "not-found": { title: "Nothing here", detail: "It may have been deleted, or the link is incomplete." },
  "no-such-person": { title: "Nobody here has that name", detail: "Check the spelling, or ask them to set up Meridio first." },
  "name-taken": { title: "That name is taken", detail: "Try another one." },
  "signed-out": { title: "You’re signed out", detail: "Sign in again to continue." },
  "wrong-keys": { title: "This sign-in doesn’t match your files", detail: "Use a passkey or wallet that’s linked to this account. Your files are safe." },
  "too-little": { title: "Not enough money in your account", detail: "Add some in Settings and try again." },
  "already-open": { title: "You already have access", detail: "No new payment was sent. Refresh to open the files." },
  "duplicate-payee": { title: "A payment recipient is listed twice", detail: "Add each collaborator once. Your own share is included automatically." },
  "checkout-busy": { title: "Checkout is open in another tab", detail: "Finish there, then refresh this page." },
  "cannot-receive": { title: "That address can’t receive this", detail: "It has to exist on Stellar and accept this token first. Nothing was sent." },
  "already-linked": { title: "That’s already linked", detail: "It opens this account already." },
  "too-many-owners": { title: "Five is the most", detail: "Remove a way to sign in before you add another." },
  "has-own-drive": { title: "That one already has its own drive", detail: "Linking it here would hide the files in that drive. Use another wallet or a new passkey." },
  "in-use": { title: "You just approved with the one you’re removing", detail: "Sign in with another one first, then remove it." },
  cancelled: { title: "Cancelled", detail: "Nothing was changed." },
};

/** Where the drive contract's own reason says more than "refused". Numbers are from contracts/drive/src/types.rs. */
const REASONS: Record<number, Problem> = {
  3: { title: "You’re not allowed to do that", detail: "Ask the owner or a manager of this folder." },
  4: { title: "Somebody else just changed this folder", detail: "Try again." },
  5: { title: "That’s too many folders inside each other", detail: "Folders can be six deep." },
  6: { title: "This folder is shared with too many people", detail: "Put them in a team and share with the team instead." },
  7: { title: "Those dates don’t work", detail: "Access has to end in the future, and after it starts." },
  9: { title: "This isn’t for sale any more", detail: "Ask the seller." },
  10: { title: "The seller just changed the offer", detail: "Reload the page to see the new one." },
  11: { title: "This folder has extra protection", detail: "Only the owner can let people in." },
  12: { title: "This folder has extra protection", detail: "Turn it on for the team too, because its members get in here." },
};

export function explain(error: unknown): Problem {
  if (error instanceof WalletProblem) return { title: "Your wallet needs attention", detail: error.message };
  if (isDriveError(error)) return (error.code === "refused" && REASONS[error.contractCode ?? 0]) || PROBLEMS[error.code] || PROBLEMS.unavailable;
  if (error instanceof ContractRefused && error.byAccount) return PROBLEMS["key-refused"];
  if (error instanceof ContractRefused) return REASONS[error.code ?? 0] ?? PROBLEMS.refused;
  return { title: "Something went wrong", detail: error instanceof Error ? error.message : "Try again." };
}
