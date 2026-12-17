import type { Offer } from "../generated/drive.ts";
import { DriveError } from "./errors.ts";
import type { NewSale } from "./types.ts";

/** Mirror the drive contract. The final recipient receives the remainder and zero transfers are skipped. */
export function payoutsFor({ price, payees }: Pick<Offer, "price" | "payees">) {
  let left = price;
  return payees.flatMap(({ to, share }, i) => {
    const amount = i === payees.length - 1 ? left : price * BigInt(share) / 10_000n;
    left -= amount;
    return amount > 0n ? [{ to, amount }] : [];
  });
}

/** Validate before creating a standalone file, publishing metadata or granting the shop a pass. */
export function offerFor({ token, price, days, payees }: NewSale): Offer {
  const recipients = new Set(payees.map(({ to }) => to));
  if (recipients.size !== payees.length) throw new DriveError("duplicate-payee");
  if (price <= 0n || !Number.isInteger(days) || days < 0 || days > 0xffff_ffff ||
      payees.length < 1 || payees.length > 10) throw new DriveError("bad-request");
  const shares = payees.map(({ to, percent }) => {
    const share = Math.round(percent * 100);
    if (!to || share <= 0 || share > 10_000 || share / 100 !== percent) throw new DriveError("bad-request");
    return { to, share };
  });
  const offer = { token, price, days, payees: shares };
  if (shares.reduce((sum, payee) => sum + payee.share, 0) !== 10_000 ||
      payoutsFor(offer).length !== payees.length) throw new DriveError("bad-request");
  return offer;
}
