import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { Accounts } from "./accounts.ts";
import { cleanUp, createApp } from "./app.ts";
import { DiskBlobs } from "./blobs.ts";
import { config } from "./config.ts";
import { DealKeeper } from "./deals.ts";
import { DealStore } from "./dealStore.ts";
import { Limits } from "./limits.ts";
import { Sales } from "./sales.ts";
import { Signals } from "./signals.ts";
import { Stellar } from "./stellar.ts";
import { openDatabase, Store } from "./store.ts";

const stellar = new Stellar(config.rpcUrl, config.network, config.relayerSecrets);
const database = openDatabase(config.dataDir);
const store = new Store(database, config.keeperKey);
const dealStore = new DealStore(database, config.keeperKey);
const accounts = new Accounts(stellar, config.network, config.deployerSecret);
const signals = new Signals();
const sales = new Sales(stellar, store);
const deals = new DealKeeper({ stellar, accounts, dealStore, signals, network: config.network });

const services = {
  network: config.network,
  stellar,
  store,
  sales,
  deals,
  dealStore,
  accounts,
  blobs: new DiskBlobs(config.dataDir),
  limits: new Limits(),
  signals,
};

const app = createApp({
  ...services,
  webOrigin: config.webOrigin,
  visitor: (c) => (config.ipHeader && c.req.header(config.ipHeader)) || getConnInfo(c).remote.address || "unknown",
});

const tidy = () => cleanUp(services).catch((error: unknown) => console.error("Clean-up failed", error));
void tidy();
setInterval(tidy, 10 * 60 * 1000).unref();
setInterval(() => {
  void sales.sweep();
  void deals.sweep();
}, 60 * 1000).unref();

serve({ fetch: app.fetch, port: config.port }, ({ port }) => console.log(`Meridio API on http://localhost:${port}`));
