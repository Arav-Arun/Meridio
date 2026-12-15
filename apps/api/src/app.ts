import {
  BlockMissing,
  type Blocks,
  type Bytes,
  ContractRefused,
  fromBase64Url,
  fromCid,
  fromHex,
  isAddress,
  type KeyRequest,
  linkMessage,
  MAX_BLOCK,
  type Network,
  toBase64Url,
  toCid,
} from "@meridio/core";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { type Context, Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import { type Accounts, readOwner } from "./accounts.ts";
import type { Faucet } from "./faucet.ts";
import { atMost, DAY, limiter, MINUTE, parse, readBody, refuse } from "./http.ts";
import type { Indexer } from "./indexer.ts";
import type { Keeper } from "./keeper.ts";
import type { Limits } from "./limits.ts";
import { readRequest, type RelayRequest } from "./permissions.ts";
import type { Relayer } from "./relayer.ts";
import type { IndexStore } from "./store.ts";

const JSON_LIMIT = 64 * 1024;
const KEYS_AT_ONCE = 32;
const HEARTBEAT_MS = 25_000;

export interface Services {
  network: Network;
  accounts: Accounts;
  faucet: Faucet;
  relayer: Relayer;
  keeper: Keeper;
  blocks: Blocks;
  store: IndexStore;
  indexer: Indexer;
  limits: Limits;
  webOrigins: string[];
  /** Returns the visitor's address, used only for limits. */
  visitor(c: Context): string;
}

interface KeysBody {
  who: string;
  wanted: KeyRequest[];
  link?: { boxes: string; signature: string };
}

export function createApp({ network, accounts, faucet, relayer, keeper, blocks, store, indexer, limits, webOrigins, visitor }: Services): Hono {
  const app = new Hono();
  if (webOrigins.length > 0) app.use(cors({ origin: webOrigins, allowMethods: ["GET", "POST"], allowHeaders: ["content-type"], maxAge: 86_400 }));
  const limit = limiter(limits, visitor);
  const json = atMost(JSON_LIMIT);

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof ContractRefused) return c.json({ error: "refused", code: error.code, detail: error.message.slice(0, 200) }, 409);
    console.error(error);
    return c.json({ error: "unavailable" }, 503);
  });

  app.get("/health", (c) => c.json({ ok: true }));

  app.post("/accounts", json, async (c) => {
    limit(c, "account", 20, DAY);
    const body = await readBody<{ salt: string; kind: string; key: string; device?: { id: string; until: number } }>(c);
    const { salt, owner, device } = parse(() => ({
      salt: fromHex(body.salt, 32),
      owner: readOwner(body.kind, body.key),
      device: body.device && { id: fromHex(body.device.id, 32), until: BigInt(body.device.until) },
    }));
    await accounts.create(salt, owner, device);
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

  app.post("/blocks", atMost(MAX_BLOCK), async (c) => {
    const block = new Uint8Array(await c.req.arrayBuffer());
    if (block.length === 0) throw refuse(400, "bad-request");
    limit(c, "store", 2 * 1024 ** 3, DAY, block.length);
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

  app.get("/keeper", (c) => c.json({ boxes: toBase64Url(keeper.publicKey) }));

  app.post("/keys", json, async (c) => {
    limit(c, "keys", 1200, 10 * MINUTE);
    const { who, wanted, link } = await readBody<KeysBody>(c);
    if (!Array.isArray(wanted) || wanted.length > KEYS_AT_ONCE) throw refuse(400, "bad-request");
    const box = await boxFor(address(who), link);
    const boxes = await Promise.all(
      wanted.map(async (request) => {
        parse(() => [fromHex(request.folder, 32), fromHex(request.key, 32)]);
        const sealed = await keeper.release(who, box, request);
        if (!sealed) throw refuse(403, "no-access");
        return toBase64Url(sealed);
      }),
    );
    return c.json({ boxes });
  });

  /** An account's box key is on Stellar. A link has no account, so its own key vouches for its box key. */
  async function boxFor(who: string, link: KeysBody["link"]): Promise<Bytes> {
    if (!link) {
      const box = await keeper.boxOf(who);
      if (!box) throw refuse(403, "no-access");
      return box;
    }
    const { boxes, signature } = parse(() => ({ boxes: fromBase64Url(link.boxes), signature: fromBase64Url(link.signature) }));
    const genuine = StrKey.isValidEd25519PublicKey(who) && Keypair.fromPublicKey(who).verify(linkMessage(boxes), signature);
    if (!genuine) throw refuse(403, "no-access");
    return boxes;
  }

  app.get("/activity/:folder", (c) => {
    limit(c, "read", 1200, 10 * MINUTE);
    return c.json({ rows: store.activity(folderId(c.req.param("folder"))) });
  });

  app.get("/shared/:account", (c) => {
    limit(c, "read", 1200, 10 * MINUTE);
    const teams = (c.req.query("teams") ?? "").split(",").filter(Boolean).slice(0, 100);
    return c.json({ folders: store.foldersOf([address(c.req.param("account")), ...teams.map(folderId)]) });
  });

  /** Sends a folder's id whenever it changes, or the account's address when something new was shared with it. */
  app.get("/live", (c) => {
    const watched = new Set((c.req.query("folders") ?? "").split(",").filter(Boolean).map(folderId));
    const account = c.req.query("account");
    return streamSSE(c, async (stream) => {
      const known = new Set(account ? store.foldersOf([account]) : []);
      const stop = indexer.onChange((changed) => {
        for (const folder of changed) if (watched.has(folder)) void stream.writeSSE({ data: folder });
        if (!account) return;
        const shared = store.foldersOf([account]);
        if (shared.some((folder) => !known.has(folder) || changed.includes(folder))) void stream.writeSSE({ data: account });
        for (const folder of shared) known.add(folder);
      });
      stream.onAbort(stop);
      while (!stream.aborted) {
        await stream.writeSSE({ event: "still-here", data: "" });
        await stream.sleep(HEARTBEAT_MS);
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
