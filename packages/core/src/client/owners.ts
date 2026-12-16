// Who owns an account. It starts with the passkey or wallet that made it, and more can be added, so that losing one
// isn't the end. All of them lead to the same drive, because each can open the same secret.

import { ed25519 } from "@noble/curves/ed25519.js";
import { type Bytes, concat, same, toHex } from "../bytes.ts";
import { accountAddress, accountInterface, type Call } from "../chain.ts";
import { derive, seal, unseal } from "../crypto.ts";
import type { Owner } from "../generated/account.ts";
import { addressBytes, addressText, direction, invitation, sameOwner } from "../owners.ts";
import { DriveError } from "./errors.ts";
import type { Context } from "./session.ts";
import type { OwnerKey, OwnerSigner } from "./types.ts";

/** Mirrors contracts/account/src/lib.rs. */
const MAX_OWNERS = 5;
const SECRET = 32;

/** The key of this owner's entry in the directory. Only the owner can work it out, so nobody else can write there. */
const finderKeyOf = (key: OwnerKey): Bytes => derive(key.secret, "owner/finder");
const finderOf = (key: OwnerKey): Bytes => new Uint8Array(ed25519.getPublicKey(finderKeyOf(key)));
const lockOf = (key: OwnerKey): Bytes => derive(key.secret, "owner/lock");

/** Which account this passkey or wallet opens, and the secret that all of its files depend on. */
export async function findAccount(ctx: Context, key: OwnerKey): Promise<{ account: string; secret: Bytes }> {
  const way = await ctx.chain.directory("way", { finder: finderOf(key) });
  if (!way) return { account: accountAddress(ctx.chain.network, key.origin), secret: key.secret };
  const opened = await unseal(lockOf(key), new Uint8Array(way.lock)).catch(() => undefined);
  // The lock names its account, so nobody can put it in front of another one.
  if (!opened || !same(opened.slice(SECRET), addressBytes(way.account))) throw new DriveError("wrong-keys", "This sign-in leads to an account it can't open");
  return { account: way.account, secret: opened.slice(0, SECRET) };
}

export interface OwnerInfo {
  id: string;
  owner: Owner;
  /** A wallet's address. Passkeys don't have one. */
  address: string | null;
}

export async function owners(ctx: Context): Promise<OwnerInfo[]> {
  const all = await ctx.chain.account(ctx.session.account, "owners");
  return all.map(([owner]) => ({ id: `${owner.tag}:${toHex(owner.values[0])}`, owner, address: addressText(owner) }));
}

/** Adds another passkey or wallet. It agrees by signing, and `current`, which already owns the account, approves. */
export async function linkOwner(ctx: Context, current: OwnerSigner, added: OwnerKey): Promise<void> {
  const { account, identity } = ctx.session;
  const { owner } = added;
  if (!owner) throw new DriveError("bad-request");
  const all = await owners(ctx);
  if (all.some((one) => sameOwner(one.owner, owner))) throw new DriveError("already-linked");
  if (all.length >= MAX_OWNERS) throw new DriveError("too-many-owners");
  const finder = finderOf(added);
  const own = accountAddress(ctx.chain.network, added.origin);
  const [elsewhere, hasDrive] = await Promise.all([ctx.chain.directory("way", { finder }), own !== account && ctx.chain.directory("profile", { account: own })]);
  // It would lead to this drive from now on, and nobody could get to its own one any more. Only an account with a name
  // has a drive: anybody can ask for an empty one to be made for a wallet.
  if (elsewhere || hasDrive) throw new DriveError("has-own-drive");

  await ctx.receipts.run("Link another way to sign in", async (report) => {
    const lock = await seal(lockOf(added), concat(identity.secret, addressBytes(account)));
    const signed = await added.sign(await invitation(ctx.chain.network, account, finder, lock), "Let me sign in to a Meridio account with this, and fully control it.");
    const finderProof = new Uint8Array(ed25519.sign(await direction(ctx.chain.network, account, lock), finderKeyOf(added)));
    const args = accountInterface.args("add_owner", { proof: { owner, signed }, finder, lock, finder_proof: finderProof });
    report({ label: "New owner recorded on Stellar", tx: await ctx.sendAsOwner(current, call(account, "add_owner", args, "Add another passkey or wallet that can fully control my Meridio account.")) });
  });
}

/** For a lost phone or wallet. It also signs out every other device. */
export async function removeOwner(ctx: Context, current: OwnerSigner, { owner }: OwnerInfo): Promise<void> {
  const { account, device } = ctx.session;
  await ctx.receipts.run("Remove a way to sign in", async (report) => {
    const args = accountInterface.args("remove_owner", { owner, device: device.public });
    const says = "Remove a passkey or wallet from my Meridio account, and sign out my other devices.";
    report({ label: "Owner removed on Stellar", tx: await ctx.sendAsOwner(current, call(account, "remove_owner", args, says), { not: owner }) });
  });
}

const call = (contract: string, method: string, args: Call["args"], says: string): Call => ({ contract, method, args, says });
