import { decodeAddress } from "@meridio/core";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import type { Limits } from "./limits.ts";

export const MINUTE = 60 * 1000;
export const DAY = 24 * 60 * MINUTE;
/** How long a request may wait for news before the app has to ask again. */
export const WAIT = 20 * 1000;

export const refuse = (status: 400 | 402 | 403 | 404 | 409 | 413 | 429, code: string) =>
  new HTTPException(status, { res: Response.json({ error: code }, { status }) });

/** Turns malformed input into a 400 instead of a crash. */
export function parse<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw refuse(400, "bad-request");
  }
}

export const smallBody = bodyLimit({ maxSize: 256 * 1024, onError: () => Response.json({ error: "too-large" }, { status: 413 }) });

export const readBody = <T>(c: Context): Promise<T> => c.req.json<T>().catch(() => Promise.reject(refuse(400, "bad-request")));

export function validAddress(text: string): string {
  decodeAddress(text);
  return text;
}

export type Limit = (c: Context, what: string, max: number, windowMs: number, amount?: number) => void;

export const limiter =
  (limits: Limits, visitor: (c: Context) => string): Limit =>
  (c, what, max, windowMs, amount = 1) => {
    if (!limits.use(`${what}:${visitor(c)}`, amount, max, windowMs)) throw refuse(429, "slow-down");
  };
