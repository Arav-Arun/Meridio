/** Match the contract's hundredths of a percent. The seller receives the rounding remainder. */
export function splitPrice(amount: bigint, shares: string[]) {
  let seller = amount;
  let remaining = 10_000;
  for (const text of shares) {
    if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(text)) return null;
    const points = Math.round(Number(text) * 100);
    const payment = amount * BigInt(points) / 10_000n;
    if (points === 0 || points >= remaining || payment === 0n) return null;
    seller -= payment;
    remaining -= points;
  }
  return { seller, percent: remaining / 100 };
}
