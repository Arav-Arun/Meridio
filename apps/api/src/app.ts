import {
  type Bytes,
  encodeRules,
  fromBase64Url,
  fromHex,
  lockedSize,
  MAX_BYTES,
  type Network,
  type Rules,
  sealTo,
  sha256,
  toBase64Url,
} from "@meridio/core";
import { type Context, Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { type Accounts, isPasskey, readPermission } from "./accounts.ts";
import { type Blobs, TooLarge } from "./blobs.ts";
import { dealRoutes } from "./dealRoutes.ts";
import type { DealKeeper } from "./deals.ts";
import type { DealStore } from "./dealStore.ts";
import { DAY, limiter, MINUTE, parse, readBody, refuse, smallBody, validAddress, WAIT } from "./http.ts";
import type { Limits } from "./limits.ts";
import type { Sales } from "./sales.ts";
import type { Signals } from "./signals.ts";
import { arg, ChainError, type ChainErrorCode, type Stellar } from "./stellar.ts";
import type { Store } from "./store.ts";

const MAX_ENVELOPE = 128 * 1024;
const MAX_ROOM_NOTE = 1024;
const KEEP_NOTES = 7 * DAY;

const STATUS: Record<ChainErrorCode, 400 | 402 | 404 | 409 | 410 | 503> = {
  exists: 409,
  "bad-rules": 400,
  "not-found": 404,
  ended: 410,
  used: 410,
  "needs-payment": 402,
  "not-for-sale": 400,
  "wrong-half": 400,
  "too-early": 409,
  "too-late": 409,
  "already-signed": 409,
  withdrawn: 410,
  over: 409,
  "nothing-delivered": 409,
  "wrong-delivery": 409,
  "bad-split": 400,
  rejected: 400,
  unavailable: 503,
};

export interface Services {
  stellar: Pick<Stellar, "read" | "call" | "ledger">;
  accounts: Accounts;
  sales: Sales;
  deals: DealKeeper;
  dealStore: DealStore;
  network: Network;
  store: Store;
  blobs: Blobs;
  limits: Limits;
  signals: Signals;
  webOrigin?: string;
  /** Returns the visitor's address, used only for limits. */
  visitor(c: Context): string;
}

interface CreateBody {
  envelope: string;
  halfB: string;
  creator: string;
  endsAt: number;
  opens: number;
  sale?: { price: string; seller: string };
  creatorSig: string;
  passSig: string;
}

export function createApp({ stellar, accounts, sales, deals, dealStore, network, store, blobs, limits, signals, webOrigin, visitor }: Services): Hono {
  const app = new Hono();
  if (webOrigin) app.use(cors({ origin: webOrigin, allowMethods: ["GET", "POST"], allowHeaders: ["content-type"], maxAge: 86_400 }));

  const limit = limiter(limits, visitor);
  const passId = (c: Context): { text: string; bytes: Bytes } => {
    const text = c.req.param("id") ?? "";
    return { text, bytes: parse(() => fromHex(text, 32)) };
  };

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof ChainError) {
      if (error.code === "rejected" || error.code === "unavailable") console.error(error.message);
      return c.json({ error: error.code }, STATUS[error.code]);
    }
    console.error(error);
    return c.json({ error: "unavailable" }, 503);
  });

  app.get("/health", (c) => c.json({ ok: true }));
  app.route("/deals", dealRoutes({ deals, dealStore, blobs, signals, limit }));

  app.post("/blobs", async (c) => {
    const size = Number(c.req.header("content-length") ?? 0);
    const max = lockedSize(MAX_BYTES);
    if (size > max) throw refuse(413, "too-large");
    limit(c, "upload", 100, DAY);
    limit(c, "upload-bytes", 1024 ** 3, DAY, size);
    if (!c.req.raw.body) throw refuse(400, "bad-request");
    try {
      return c.json({ id: await blobs.put(c.req.raw.body, max) }, 201);
    } catch (error) {
      if (error instanceof TooLarge) throw refuse(413, "too-large");
      throw error;
    }
  });

  app.get("/blobs/:id", async (c) => {
    const blob = await blobs.get(c.req.param("id"));
    if (!blob) throw refuse(404, "not-found");
    return c.body(blob.body, 200, {
      "content-type": "application/octet-stream",
      "content-length": String(blob.size),
      "cache-control": "no-store",
    });
  });

  app.post("/passes/:id", smallBody, async (c) => {
    limit(c, "create", 100, DAY);
    const id = passId(c);
    const body = await readBody<CreateBody>(c);
    const { envelope, halfB, creatorSig, passSig, creator, blob, sale } = parse(() => {
      const bytes = fromBase64Url(body.envelope);
      const described = JSON.parse(new TextDecoder().decode(bytes)) as { blob: unknown };
      if (bytes.length > MAX_ENVELOPE || typeof described.blob !== "string") throw new Error();
      if (!Number.isSafeInteger(body.endsAt) || !Number.isSafeInteger(body.opens)) throw new Error();
      return {
        envelope: bytes,
        blob: described.blob,
        halfB: fromHex(body.halfB, 32),
        creator: fromHex(body.creator, 32),
        creatorSig: fromHex(body.creatorSig, 64),
        passSig: fromHex(body.passSig, 64),
        // Only our own token: a made-up one could fail at the moment Half B is revealed.
        sale: body.sale && { price: BigInt(body.sale.price), seller: validAddress(body.sale.seller), token: network.token },
      };
    });
    if (!(await blobs.get(blob).then((found) => found?.body.cancel().then(() => true)))) throw refuse(400, "no-file");

    // Stellar stores only fingerprints, worked out here, so the stored envelope and Half B always match them.
    const rules: Rules = {
      content: await sha256(envelope),
      creator,
      endsAt: body.endsAt,
      lock: await sha256(halfB),
      opensLeft: body.opens,
      ...(sale && { sale }),
    };
    const tx = await stellar.call("create", [
      arg.bytes(id.bytes),
      arg.encoded(encodeRules(rules)),
      arg.bytes(creatorSig),
      arg.bytes(passSig),
    ]);
    await store.add(id.text, { envelope, blob, endsAt: body.endsAt }, halfB);
    signals.changed(id.text);
    return c.json({ tx }, 201);
  });

  /** With `?wait`, holds the request until the sender finishes uploading. */
  app.get("/passes/:id", async (c) => {
    limit(c, "read", 600, 10 * MINUTE);
    const id = passId(c);
    if (c.req.query("wait") !== undefined && !store.find(id.text)) await signals.wait(id.text, WAIT, c.req.raw.signal);
    const [stored, onChain] = [store.find(id.text), await readRules(stellar, id.bytes)];
    if (!onChain) return c.json({ state: "unknown" });
    const state = onChain.endsAt * 1000 <= Date.now() ? "ended" : onChain.opensLeft === 0 ? "used" : "ready";
    return c.json({
      state,
      endsAt: onChain.endsAt,
      opensLeft: onChain.opensLeft,
      price: onChain.price,
      envelope: stored && toBase64Url(stored.envelope),
    });
  });

  app.get("/ledger", async (c) => {
    limit(c, "read", 600, 10 * MINUTE);
    return c.json({ ledger: await stellar.ledger() });
  });

  /** The keeper: Half B leaves only after Stellar has recorded this device's open, or its payment. */
  app.post("/passes/:id/open", smallBody, async (c) => {
    limit(c, "open", 60, 10 * MINUTE);
    const id = passId(c);
    const body = await c.req
      .json<{ reader: string; sig: string; buyer?: string; auth?: string }>()
      .catch(() => Promise.reject(refuse(400, "bad-request")));
    const { reader, sig } = parse(() => ({ reader: fromHex(body.reader, 32), sig: fromHex(body.sig, 64) }));
    const half = await store.half(id.text);
    if (!half) throw refuse(404, "not-found");
    const answer = async (tx?: string) => c.json({ half: toBase64Url(await sealTo(reader, half)), tx });
    const proof = [arg.bytes(id.bytes), arg.bytes(reader)];

    if (await stellar.read("may_read", proof)) return answer();
    const { buyer, auth } = body;
    // "paid" here means an earlier payment went through, but something interrupted the unlock.
    const sale = await sales.state(id.text, reader);
    if (sale === "returning") throw refuse(409, "refund-soon");
    if (sale === "none" && buyer && auth) {
      const { price } = (await readRules(stellar, id.bytes)) ?? {};
      const permission = parse(() => readPermission(auth, validAddress(buyer)));
      if (price && (await accounts.balance(buyer)) < BigInt(price)) throw refuse(402, "too-little");
      await sales.pay(id.text, [...proof, arg.address(buyer), arg.bytes(sig)], permission);
    }
    const paid = sale === "paid" || (buyer && auth);
    const tx = paid ? await sales.settle(id.text, half) : await stellar.call("open", [...proof, arg.bytes(sig)]);
    signals.changed(`${id.text}:opened`);
    return answer(tx);
  });

  /** Tells the sender's screen when the number of opens left changes. */
  app.get("/passes/:id/opened", async (c) => {
    limit(c, "read", 600, 10 * MINUTE);
    const id = passId(c);
    const before = Number(c.req.query("left"));
    let rules = await readRules(stellar, id.bytes);
    if (rules && rules.opensLeft === before) {
      await signals.wait(`${id.text}:opened`, WAIT, c.req.raw.signal);
      rules = await readRules(stellar, id.bytes);
    }
    return c.json({ opensLeft: rules?.opensLeft ?? null });
  });

  app.post("/passes/:id/cancel", smallBody, async (c) => {
    limit(c, "create", 100, DAY);
    const id = passId(c);
    const body = await readBody<{ sig: string }>(c);
    const tx = await stellar.call("cancel", [arg.bytes(id.bytes), arg.bytes(parse(() => fromHex(body.sig, 64)))]);
    // Once Half B is gone, nobody new can open the file, whatever happens to this server.
    store.remove(id.text);
    signals.changed(`${id.text}:opened`);
    return c.json({ tx });
  });

  const describe = async (salt: Bytes) => {
    const address = accounts.address(salt);
    return { address, balance: String(await accounts.balance(address)) };
  };

  app.post("/accounts/:id", smallBody, async (c) => {
    limit(c, "account", 20, DAY);
    const salt = passId(c).bytes;
    const body = await readBody<{ key: string }>(c);
    const key = parse(() => fromHex(body.key, 65));
    if (!isPasskey(key)) throw refuse(400, "bad-request");
    await accounts.create(salt, key);
    return c.json(await describe(salt), 201);
  });

  app.get("/accounts/:id", async (c) => {
    limit(c, "read", 600, 10 * MINUTE);
    const salt = passId(c).bytes;
    if (!(await accounts.exists(salt))) throw refuse(404, "no-account");
    return c.json(await describe(salt));
  });

  // Passkey accounts and ordinary wallets share everything below. Only their signatures differ.
  const owner = (c: Context): string => parse(() => validAddress(c.req.param("address") ?? ""));
  const balanceOf = async (address: string) => ({ address, balance: String(await accounts.balance(address)) });

  app.get("/balances/:address", async (c) => {
    limit(c, "read", 600, 10 * MINUTE);
    return c.json(await balanceOf(owner(c)));
  });

  app.post("/balances/:address/top-up", async (c) => {
    limit(c, "top-up", 10, DAY);
    const address = owner(c);
    await accounts.topUp(address);
    return c.json(await balanceOf(address));
  });

  app.post("/balances/:address/send", smallBody, async (c) => {
    limit(c, "send", 60, DAY);
    const from = owner(c);
    const body = await c.req
      .json<{ to: string; amount: string; auth: string }>()
      .catch(() => Promise.reject(refuse(400, "bad-request")));
    const { to, amount } = parse(() => ({ to: validAddress(body.to), amount: BigInt(body.amount) }));
    parse(() => readPermission(body.auth, from));
    if (amount <= 0n) throw refuse(400, "bad-request");
    if ((await accounts.balance(from)) < amount) throw refuse(402, "too-little");
    await accounts.send(from, to, amount, body.auth).catch((error: unknown) => {
      // The token has its own error numbers, so ours would be misleading here.
      if (error instanceof ChainError && error.code !== "unavailable") throw refuse(400, "cant-send");
      throw error;
    });
    return c.json(await balanceOf(from));
  });

  app.post("/rooms/:id", smallBody, async (c) => {
    limit(c, "room", 60, 10 * MINUTE);
    const id = passId(c);
    const body = await readBody<{ note: string }>(c);
    if (typeof body.note !== "string" || body.note.length > MAX_ROOM_NOTE) throw refuse(400, "bad-request");
    if (!store.addNote(id.text, body.note, Date.now())) throw refuse(409, "room-full");
    signals.changed(`room:${id.text}`);
    return c.body(null, 204);
  });

  /** Waits for a note newer than `after`. Reading never deletes, since anyone with the link could ask. */
  app.get("/rooms/:id", async (c) => {
    limit(c, "read", 600, 10 * MINUTE);
    const id = passId(c);
    const after = Number(c.req.query("after")) || 0;
    if (store.notes(id.text, after).length === 0) await signals.wait(`room:${id.text}`, WAIT, c.req.raw.signal);
    return c.json({ notes: store.notes(id.text, after) });
  });

  return app;
}

interface OnChain {
  endsAt: number;
  opensLeft: number;
  price?: string;
}

async function readRules(stellar: Services["stellar"], id: Bytes): Promise<OnChain | undefined> {
  const found = (await stellar.read("get", [arg.bytes(id)])) as
    | { ends_at: bigint; opens_left: number; terms: ["Free"] | ["Sale", { price: bigint }] }
    | null
    | undefined;
  if (!found) return undefined;
  const [kind, sale] = found.terms;
  return {
    endsAt: Number(found.ends_at),
    opensLeft: found.opens_left,
    ...(kind === "Sale" && { price: String(sale.price) }),
  };
}

/** Deletes everything that has ended, plus uploads that nothing uses. */
export async function cleanUp({ store, dealStore, blobs, limits }: Pick<Services, "store" | "dealStore" | "blobs" | "limits">): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  store.removeEnded(now);
  dealStore.removeOld(now);
  store.removeNotes(Date.now() - KEEP_NOTES);
  limits.sweep();
  for (const id of await blobs.olderThan(60 * MINUTE)) if (!store.hasBlob(id) && !dealStore.hasBlob(id)) await blobs.remove(id);
}

