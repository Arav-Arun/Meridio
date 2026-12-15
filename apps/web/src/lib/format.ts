import { network } from "./app.tsx";

export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(" ");

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 10 || Number.isInteger(value) ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export const now = (): number => Math.floor(Date.now() / 1000);

function span(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 && h < 10 ? `${h} h ${m % 60} min` : `${h} h`;
  return `${Math.round(h / 24)} days`;
}

export function formatUntil(until: number | null): string {
  if (until === null) return "No end date";
  return until > now() ? `Ends in ${span(until - now())}` : `Ended ${span(now() - until)} ago`;
}

export const formatDate = (at: number): string => new Date(at * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const formatAgo = (at: number): string => (now() - at < 5 ? "just now" : `${span(now() - at)} ago`);

export const explorer = (kind: "tx" | "contract" | "account", id: string): string => `${network.explorer}/${kind}/${id}`;

export const tokenName = (token: string): string => (token === network.usdc ? "USDC" : token === network.xlm ? "XLM" : "tokens");
