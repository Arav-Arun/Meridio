import { MAX_BYTES, MeridioError } from "@meridio/core";

const MESSAGES: Record<string, string> = {
  used: "Someone has already opened this file, and it was set to open a limited number of times. Ask the sender for a new one.",
  ended: "This file's time is up. Ask the sender for a new one.",
  "not-found": "This link is no longer available. Whoever sent it may have taken it back.",
  "too-large": `Files can be up to ${size(MAX_BYTES)} in total. Choose fewer or smaller files.`,
  "too-little": "There isn't enough in your balance for this.",
  "refund-soon": "Your payment went through, but the file couldn't be unlocked in time. The money returns to your balance within the hour.",
  "cant-send": "Stellar refused that transfer. Check the address. A brand new address needs at least 1 XLM.",
  "already-signed": "This deal has already been signed.",
  "too-late": "The time for this has passed.",
  withdrawn: "This offer was taken back.",
  over: "This deal has already ended.",
  "nothing-delivered": "There is no delivery to answer. It may already have been answered.",
  "wrong-delivery": "The files changed while you were looking. Check the new ones first.",
  "bad-split": "That's more than the deal still holds.",
  "bad-rules": "Those terms can't be used. Check the amounts and dates.",
  "slow-down": "That's a lot of requests. Wait a few minutes, then try again.",
};

export function explain(error: unknown): string {
  if (error instanceof MeridioError) return MESSAGES[error.code] ?? "Meridio couldn't reach Stellar. Check your connection and try again.";
  if (error instanceof DOMException) return "This device couldn't use a passkey. Try another browser or device.";
  if (error instanceof TypeError) return "You seem to be offline. Check your connection and try again.";
  return "The file couldn't be unlocked. Ask the sender for a new one.";
}

export function size(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit === 0 || value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });

/** "today at 18:30", "tomorrow at 09:00" or "Friday 2 January at 09:00". */
export function when(seconds: number): string {
  const date = new Date(seconds * 1000);
  const today = new Date();
  const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - today.setHours(0, 0, 0, 0)) / 86_400_000);
  const name = { "-1": "yesterday", 0: "today", 1: "tomorrow" }[days] ?? day.format(date);
  return `${name} at ${time.format(date)}`;
}

const STROOPS = 10_000_000n;

/** "2.5 XLM". Amounts are whole stroops, so nothing is ever rounded away. */
export function money(stroops: bigint): string {
  const part = String(stroops % STROOPS).padStart(7, "0").replace(/0+$/, "");
  return `${(stroops / STROOPS).toLocaleString()}${part && `.${part}`} XLM`;
}

/** Reads what someone typed, such as "2.5". Returns undefined if it isn't an amount above zero. */
export function readMoney(text: string): bigint | undefined {
  const match = /^(\d{1,9})(?:[.,](\d{1,7}))?$/.exec(text.trim());
  if (!match) return undefined;
  const stroops = BigInt(match[1]!) * STROOPS + BigInt((match[2] ?? "").padEnd(7, "0"));
  return stroops > 0n ? stroops : undefined;
}

export const fileList = (names: string[]): string =>
  names.length <= 1 ? (names[0] ?? "") : `${names[0]} and ${names.length - 1} more`;

export const people = (count: number): string => (count === 1 ? "one person" : `${count} people`);
