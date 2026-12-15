import { type Bytes, fromBase64Url, fromHex, type TermsWire } from "@meridio/core";
import { type Context, Hono } from "hono";
import type { Blobs } from "./blobs.ts";
import type { DealKeeper } from "./deals.ts";
import type { DealStore } from "./dealStore.ts";
import { DAY, type Limit, MINUTE, parse, readBody, refuse, smallBody, validAddress, WAIT } from "./http.ts";
import type { Signals } from "./signals.ts";

const MAX_SEALED = 128 * 1024;
const MAX_OFFER = 30 * DAY;

interface Services {
  deals: DealKeeper;
  dealStore: DealStore;
  blobs: Blobs;
  signals: Signals;
  limit: Limit;
}

function sealed(text: string): Bytes {
  const bytes = fromBase64Url(text);
  if (bytes.length === 0 || bytes.length > MAX_SEALED) throw new Error("Wrong size");
  return bytes;
}

function readTerms(terms: TermsWire): TermsWire {
  const amount = (text: string) => String(BigInt(text));
  const whole = (n: number) => {
    if (!Number.isSafeInteger(n) || n < 0) throw new Error("Not a whole number");
    return n;
  };
  const read = {
    deposit: amount(terms.deposit),
    stages: terms.stages.map(amount),
    lasts: whole(terms.lasts),
    maker: validAddress(terms.maker),
    review: whole(terms.review),
    signBy: whole(terms.signBy),
  };
  const opensFor = read.signBy * 1000 - Date.now();
  if (opensFor <= 0 || opensFor > MAX_OFFER) throw new Error("Wrong end date");
  return read;
}

export function dealRoutes({ deals, dealStore, blobs, signals, limit }: Services): Hono {
  const app = new Hono();
  app.use(smallBody);

  const room = (c: Context): string => {
    const text = c.req.param("room") ?? "";
    parse(() => fromHex(text, 32));
    return text;
  };
  const change = <T>(path: string, run: (room: string, body: T) => Promise<string | undefined>) =>
    app.post(`/:room/${path}`, async (c) => {
      limit(c, "deal", 200, DAY);
      const tx = await run(room(c), await readBody<T>(c));
      return c.json({ ...(tx && { tx }) });
    });

  app.post("/:room", async (c) => {
    limit(c, "deal", 200, DAY);
    const body = await readBody<{ agreement: string; terms: TermsWire; auth: string }>(c);
    const deal = parse(() => ({ room: room(c), agreement: sealed(body.agreement), terms: readTerms(body.terms), auth: String(body.auth) }));
    deals.offer(deal);
    return c.json({}, 201);
  });

  /** With `?after`, holds the request until there is something newer than that version. */
  app.get("/:room", async (c) => {
    limit(c, "read", 600, 10 * MINUTE);
    const name = room(c);
    const after = c.req.query("after");
    if (after !== undefined && dealStore.find(name)?.version === Number(after)) {
      await signals.wait(`deal:${name}`, WAIT, c.req.raw.signal);
    }
    return c.json(await deals.view(name));
  });

  change<{ client: string; auth: string }>("sign", (name, { client, auth }) => deals.sign(name, parse(() => validAddress(client)), auth));
  change<{ auth: string }>("withdraw", (name, { auth }) => deals.withdraw(name, auth));
  change<{ auth: string }>("accept", (name, { auth }) => deals.accept(name, auth));
  change<{ note: string; auth: string }>("changes", (name, { note, auth }) => {
    parse(() => sealed(note));
    return deals.askChanges(name, note, auth);
  });
  change<{ from: string; toMaker: string; auth: string }>("split", (name, { from, toMaker, auth }) =>
    deals.split(name, parse(() => validAddress(from)), parse(() => BigInt(toMaker)), auth),
  );
  change<{ envelope: string; half: string; auth: string }>("deliver", async (name, body) => {
    const { envelope, half, blob } = parse(() => {
      const bytes = sealed(body.envelope);
      const described = JSON.parse(new TextDecoder().decode(bytes)) as { blob: unknown };
      const key = fromBase64Url(body.half);
      if (typeof described.blob !== "string" || key.length !== 32) throw new Error("Incomplete");
      return { envelope: bytes, half: key, blob: described.blob };
    });
    const found = await blobs.get(blob);
    if (!found) throw refuse(400, "no-file");
    await found.body.cancel();
    return deals.deliver(name, envelope, half, blob, body.auth);
  });

  return app;
}
