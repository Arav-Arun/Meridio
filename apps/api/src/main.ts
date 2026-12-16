import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { Chain, Keepers } from "@meridio/core";
import { keeperFrom } from "@meridio/keeper";
import { Accounts } from "./accounts.ts";
import { createApp } from "./app.ts";
import { Caretaker } from "./caretaker.ts";
import { config } from "./config.ts";
import { Copies } from "./copies.ts";
import { Faucet } from "./faucet.ts";
import { filecoin } from "./filecoin.ts";
import { Indexer } from "./indexer.ts";
import { Limits } from "./limits.ts";
import { Relayer } from "./relayer.ts";
import { startStorage } from "./storage.ts";
import { IndexStore } from "./store.ts";
import { AgentShop } from "./x402.ts";

const { network } = config;
const chain = new Chain(network);
const blocks = await startStorage(config.dataDir, config.ipfsNetwork);
const relayer = new Relayer(network, config.payerSecrets);
const store = new IndexStore(config.dataDir, network.drive);
const indexer = new Indexer(network, store);
const limits = new Limits();

const app = createApp({
  network,
  accounts: new Accounts(chain, relayer, config.deployerSecret),
  faucet: new Faucet(chain, relayer, config.deployerSecret),
  relayer,
  ...(process.env.KEEPER_KEY && { keeper: keeperFrom(process.env) }),
  shop: new AgentShop({ network, reader: { chain, blocks, keepers: new Keepers(network.keepers) }, relayer, secret: config.shopKey, publicUrl: config.publicUrl }),
  blocks,
  store,
  indexer,
  limits,
  webOrigins: config.webOrigins,
  visitor: (c) => (config.ipHeader && c.req.header(config.ipHeader)) || getConnInfo(c).remote.address || "unknown",
});

indexer.start();
new Caretaker(chain, relayer, store).start();
if (config.filecoin) new Copies(blocks, filecoin(config.filecoin), config.dataDir).start();
setInterval(() => limits.sweep(), 10 * 60 * 1000).unref();
serve({ fetch: app.fetch, port: config.port }, ({ port }) => console.log(`Meridio API on http://localhost:${port}`));
