const UNITS = 10_000_000n;

/** Stellar counts every token in ten-millionths. */
export function formatAmount(amount: bigint): string {
  const part = (amount % UNITS).toString().padStart(7, "0").replace(/0+$/, "");
  return `${(amount / UNITS).toLocaleString("en-US")}${part && `.${part}`}`;
}

export function parseAmount(text: string): bigint | undefined {
  const value = text.trim();
  if (value.includes(",") && !/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(value)) return undefined;
  const match = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(value.replace(/,/g, ""));
  return match ? BigInt(match[1]!) * UNITS + BigInt((match[2] ?? "").padEnd(7, "0")) : undefined;
}
