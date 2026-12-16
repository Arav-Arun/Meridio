import {
  BlockMissing,
  type Blocks,
  type Bytes,
  ContractRefused,
  fromCid,
  fromHex,
  isAddress,
  MAX_BLOCK,
  type Network,
  toBase64Url,
  toCid,
} from "@meridio/core";
import type { Keeper } from "@meridio/keeper";
import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from "@x402/core/http";
import { type Context, Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { type Accounts, readOwner } from "./accounts.ts";
import type { Faucet } from "./faucet.ts";
import { atMost, DAY, limiter, MINUTE, parse, readBody, refuse } from "./http.ts";
import type { Indexer } from "./indexer.ts";
import type { Limits } from "./limits.ts";
import { readRequest, type RelayRequest } from "./permissions.ts";
import type { Relayer } from "./relayer.ts";
import { sharesAfter } from "./shares.ts";
import { StorageFull } from "./storage.ts";
import type { IndexStore } from "./store.ts";
import { type AgentShop, PaymentRefused } from "./x402.ts";

const JSON_LIMIT = 64 * 1024;
/** Enough for the largest file and then some, while nobody can fill the disk alone. */
const STORE_A_DAY = 512 * 1024 ** 2;
const HEARTBEAT_MS = 25_000;
const MAX_STREAMS = 256;
const STREAMS_PER_VISITOR = 12;

export interface Services {
  network: Network;
  accounts: Accounts;
  faucet: Faucet;
  relayer: Relayer;
  /** This server can also be one of the three keepers. The other two have to be somewhere else. */
  keeper?: Keeper;
  shop: AgentShop;
  blocks: Blocks;
  store: IndexStore;
  indexer: Indexer;
  limits: Limits;
  webOrigins: string[];
  /** Returns the visitor's address, used only for limits. */
  visitor(c: Context): string;
}

export function createApp({ network, accounts, faucet, relayer, keeper, shop, blocks, store, indexer, limits, webOrigins, visitor }: Services): Hono {
  const app = new Hono();
  if (keeper) app.all("/keeper", (c) => keeper.fetch(c.req.raw));
  if (webOrigins.length > 0) app.use(cors({ origin: webOrigins, allowMethods: ["GET", "POST"], allowHeaders: ["content-type"], maxAge: 86_400 }));
  const limit = limiter(limits, visitor);
  const json = atMost(JSON_LIMIT);
  const connections = new Map<string, number>();
  let streams = 0;

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof ContractRefused && error.byAccount) return c.json({ error: "key-refused", detail: error.message.slice(0, 200) }, 403);
    if (error instanceof ContractRefused) return c.json({ error: "refused", code: error.code, detail: error.message.slice(0, 200) }, 409);
    if (error instanceof StorageFull) return refuse(507, "storage-full").getResponse();
    console.error(error);
    return c.json({ error: "unavailable" }, 503);
  });

  app.get("/health", (c) => c.json({ ok: true }));

  app.post("/accounts", json, async (c) => {
    limit(c, "account", 20, DAY);
    const { kind, key, passkey } = await readBody<{ kind: string; key: string; passkey?: { seed: string; device: string; until: number } }>(c);
    const [owner, extra] = parse(() => [
      readOwner(kind, key),
      passkey && { seed: fromHex(passkey.seed, 32), device: fromHex(passkey.device, 32), until: BigInt(passkey.until) },
    ]);
    await accounts.create(owner, extra);
    return c.json({}, 201);
  });

  app.post("/top-up/:account", async (c) => {
    limit(c, "top-up", 10, DAY);
    await faucet.give(address(c.req.param("account")));
    return c.json({});
  });

  app.post("/relay", json, async (c) => {
    limit(c, "relay", 300, 10 * MINUTE);
    const body = await readBody<RelayRequest>(c);
    const { contract, method, args, auth } = parse(() => readRequest(network, relayer, body));
    const tx = await relayer.call(contract, method, args, auth);
    // Open screens hear about it now instead of at the next look.
    void indexer.catchUp().catch(() => undefined);
    return c.json({ tx });
  });

  /** A pass that may change a folder has to be an account on Stellar first. Who it belongs to, we don't know either. */
  app.post("/passes/:address", json, async (c) => {
    limit(c, "pass", 60, DAY);
    const { folder } = await readBody<{ folder: string }>(c);
    if (!(await accounts.openPass(address(c.req.param("address")), folderId(folder)))) throw refuse(403, "no-access");
    return c.json({}, 201);
  });

  app.post("/blocks", atMost(MAX_BLOCK), async (c) => {
    const block = new Uint8Array(await c.req.arrayBuffer());
    if (block.length === 0) throw refuse(400, "bad-request");
    limit(c, "store", STORE_A_DAY, DAY, block.length);
    return c.json({ cid: toCid(await blocks.put(block)) }, 201);
  });

  /** Answers like an IPFS gateway. A block never changes, so it can be kept forever. */
  app.get("/blocks/:cid", async (c) => {
    const hash = parse(() => fromCid(c.req.param("cid")));
    try {
      return c.body(await blocks.get(hash), 200, { "content-type": "application/vnd.ipld.raw", "cache-control": "public, max-age=31536000, immutable" });
    } catch (error) {
      if (error instanceof BlockMissing) throw refuse(404, "not-found");
      throw error;
    }
  });

  app.get("/shop", (c) => c.json({ boxes: toBase64Url(shop.publicKey) }));

  app.get("/activity/:folder", (c) => {
    limit(c, "read", 1200, 10 * MINUTE);
    return c.json({ rows: store.activity(folderId(c.req.param("folder"))) });
  });

  /** Everything that anybody shared. Each browser finds its own part, so we never learn who was looking for what. */
  app.get("/shares", async (c) => {
    limit(c, "read", 1200, 10 * MINUTE);
    const after = Number(c.req.query("after") ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) throw refuse(400, "bad-request");
    return c.json(await sharesAfter(store, blocks, after));
  });

  /** Where programs buy what is for sale: the price first, then the files once a payment comes with the request. */
  app.get("/x402/:folder", async (c) => {
    limit(c, "x402", 600, 10 * MINUTE);
    const folder = folderId(c.req.param("folder"));
    const quote = await shop.quote(folder);
    if (!quote) throw refuse(404, "not-found");
    c.header("cache-control", "private, no-store");
    const signed = c.req.header("payment-signature");
    const ask = (error: string) => c.json({ ...quote, error }, 402, { "payment-required": encodePaymentRequiredHeader({ ...quote, error }) });
    if (!signed) return ask("Payment required");
    try {
      const delivery = await shop.buy(folder, quote, parse(() => decodePaymentSignatureHeader(signed)));
      void indexer.catchUp().catch(() => undefined);
      const { transaction, buyer: payer } = delivery;
      return c.json(delivery, 200, { "payment-response": encodePaymentResponseHeader({ success: true, transaction, payer, network: shop.chainName }) });
    } catch (error) {
      if (!(error instanceof PaymentRefused)) throw error;
      c.header("payment-response", encodePaymentResponseHeader({ success: false, errorReason: error.message, transaction: "", network: shop.chainName }));
      return ask(error.message);
    }
  });

  app.get("/x402/:folder/files/:file", async (c) => {
    limit(c, "x402-files", 200, 10 * MINUTE);
    const found = await shop.open(folderId(c.req.param("folder")), c.req.param("file"), address(c.req.query("buyer") ?? ""), c.req.query("pass") ?? "");
    if (!found) throw refuse(403, "no-access");
    const { file, pieces } = found;
    // What somebody sells is never shown as a page of ours.
    return c.body(Readable.toWeb(Readable.from(pieces)) as ReadableStream<Bytes>, 200, {
      "content-type": "application/octet-stream",
      "content-length": String(file.size),
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    });
  });

  /** Sends the id of every folder that changes to everyone. Each browser picks out what it cares about. */
  app.get("/live", (c) => {
    const ip = visitor(c);
    const active = connections.get(ip) ?? 0;
    if (streams >= MAX_STREAMS || active >= STREAMS_PER_VISITOR) throw refuse(429, "slow-down");
    connections.set(ip, active + 1);
    streams++;
    return streamSSE(c, async (stream) => {
      const controller = new AbortController();
      let open = true;
      let stop: (() => void) | undefined;
      const close = () => {
        if (!open) return;
        open = false;
        controller.abort();
        stop?.();
        streams--;
        const count = connections.get(ip) ?? 0;
        if (count <= 1) connections.delete(ip);
        else connections.set(ip, count - 1);
      };
      stream.onAbort(close);
      try {
        stop = indexer.onChange((changed) => {
          for (const folder of changed) void stream.writeSSE({ data: folder });
        });
        while (!stream.aborted) {
          await stream.writeSSE({ event: "still-here", data: "" });
          await sleep(HEARTBEAT_MS, undefined, { signal: controller.signal }).catch((error: unknown) => {
            if (!controller.signal.aborted) throw error;
          });
        }
      } finally {
        close();
      }
    });
  });

  return app;
}

const folderId = (text: string): string => parse(() => (fromHex(text, 32), text));

function address(text: string): string {
  if (!isAddress(text)) throw refuse(400, "bad-request");
  return text;
}
