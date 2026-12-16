import { ContractRefused, transfer } from "../chain.ts";
import { isAddress } from "../names.ts";
import { DriveError } from "./errors.ts";
import type { Context } from "./session.ts";
import { findPerson } from "./sharing.ts";
import type { OwnerSigner } from "./types.ts";

/** Sends money to somebody on Meridio, or to any Stellar address. */
export async function send(ctx: Context, key: OwnerSigner, token: string, who: string, amount: bigint): Promise<void> {
  const { account } = ctx.session;
  const to = isAddress(who) ? who : (await findPerson(ctx, who)).account;
  if (to === account || amount <= 0n) throw new DriveError("bad-request");
  if ((await ctx.chain.balance(token, account)) < amount) throw new DriveError("too-little");
  // An ordinary Stellar account has to exist, and agree to hold a token, before it can get any.
  await ctx.chain.balance(token, to).catch((error: unknown) => {
    throw error instanceof ContractRefused ? new DriveError("cannot-receive") : error;
  });
  await ctx.receipts.run("Send money", async (report) => {
    report({ label: "Sent on Stellar", tx: await ctx.sendAsOwner(key, transfer(token, account, to, amount, "Send money from my Meridio account.")) });
  });
}
