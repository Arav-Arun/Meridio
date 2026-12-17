/** Names are case insensitive and may be typed with an @. The seller is already included. */
export function payeeProblem(seller: string, collaborators: string[]): string | undefined {
  const seen = new Set<string>();
  for (const input of collaborators) {
    const name = input.trim().toLowerCase().replace(/^@/, "");
    if (!name) return "Enter each collaborator’s Meridio name.";
    if (name === seller.toLowerCase()) return "Your own share is already included.";
    if (seen.has(name)) return `Add @${name} only once.`;
    seen.add(name);
  }
}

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
