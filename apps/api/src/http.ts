import type { DriveErrorCode } from "@meridio/core";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import type { Limits } from "./limits.ts";

export const MINUTE = 60 * 1000;
export const DAY = 24 * 60 * MINUTE;

export const refuse = (status: 400 | 403 | 404 | 413 | 429 | 507, error: DriveErrorCode) =>
  new HTTPException(status, { res: Response.json({ error }, { status }) });

/** Turns malformed input into a 400 instead of a crash. */
export function parse<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw refuse(400, "bad-request");
  }
}

export const atMost = (maxSize: number) => bodyLimit({ maxSize, onError: () => Response.json({ error: "too-large" }, { status: 413 }) });

export const readBody = <T>(c: Context): Promise<T> => c.req.json<T>().catch(() => Promise.reject(refuse(400, "bad-request")));

export type Limit = (c: Context, what: string, max: number, windowMs: number, amount?: number) => void;

export const limiter =
  (limits: Limits, visitor: (c: Context) => string): Limit =>
  (c, what, max, windowMs, amount = 1) => {
    if (!limits.use(`${what}:${visitor(c)}`, amount, max, windowMs)) throw refuse(429, "slow-down");
  };
