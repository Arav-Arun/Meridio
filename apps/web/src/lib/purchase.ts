import { type Activity, DriveError, type ForSale } from "@meridio/core";

/** A single payee is necessary for x402, but the seller can also remove the shop's pass. */
export async function agentOfferMatches(response: Response, sale: Pick<ForSale, "price" | "token" | "days" | "payouts">): Promise<boolean> {
  if (response.status !== 402 || sale.payouts.length !== 1) return false;
  const { accepts } = await response.json();
  const offer = accepts?.[0];
  return offer?.scheme === "exact" && offer.asset === sale.token && offer.amount === String(sale.price) &&
    offer.payTo === sale.payouts[0]!.to && offer.extra?.days === sale.days;
}

/** Don't queue a second payment behind a wallet prompt in another tab. */
export async function checkout(account: string, id: string, pay: () => Promise<string>): Promise<string> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return pay();
  return locks.request(`meridio:buy:${account}:${id}`, { ifAvailable: true }, (lock) => {
    if (!lock) throw new DriveError("checkout-busy");
    return pay();
  });
}

/** Undefined means the index has not yet supplied a verified record for this payment. */
export function purchaseEnd(history: Activity, tx: string, account: string, amount: bigint): number | null | undefined {
  if (!history.genuine) return undefined;
  const entry = history.entries.find((item) => item.tx === tx && item.by.account === account);
  if (entry?.action.tag !== "Bought" || entry.action.values[0] !== amount) return undefined;
  const until = entry.action.values[1];
  return until === null ? null : Number(until);
}
