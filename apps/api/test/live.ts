// Sends real files through Stellar testnet and a local server. Run with `pnpm --filter @meridio/api run live`.
import assert from "node:assert/strict";
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { Keypair } from "@stellar/stellar-sdk";
import {
  type Account,
  boxKeys,
  type Bytes,
  concat,
  Meridio,
  MeridioError,
  passkeySignature,
  type Payer,
  random,
  type SentPass,
  type ShareOptions,
  testnet,
  toBase64Url,
  utf8,
  walletSignature,
} from "@meridio/core";
import { Accounts } from "../src/accounts.ts";
import { createApp } from "../src/app.ts";
import { DiskBlobs } from "../src/blobs.ts";
import { config } from "../src/config.ts";
import { DealKeeper } from "../src/deals.ts";
import { DealStore } from "../src/dealStore.ts";
import { Limits } from "../src/limits.ts";
import { Sales } from "../src/sales.ts";
import { Signals } from "../src/signals.ts";
import { Stellar } from "../src/stellar.ts";
import { openDatabase, Store } from "../src/store.ts";

const dir = mkdtempSync(join(tmpdir(), "meridio-"));
const stellar = new Stellar(config.rpcUrl, testnet, config.relayerSecrets);
const database = openDatabase(dir);
const store = new Store(database, config.keeperKey);
const dealStore = new DealStore(database, config.keeperKey);
const accounts = new Accounts(stellar, testnet, config.deployerSecret);
const signals = new Signals();
const deals = new DealKeeper({ stellar, accounts, dealStore, signals, network: testnet });
const app = createApp({
  network: testnet,
  stellar,
  store,
  sales: new Sales(stellar, store),
  deals,
  dealStore,
  accounts,
  blobs: new DiskBlobs(dir),
  limits: new Limits(),
  signals,
  visitor: () => "test",
});
const server = serve({ fetch: app.fetch, port: 0 });
const address = server.address();
if (!address || typeof address === "string") throw new Error("The server didn't start");
const meridio = new Meridio(`http://localhost:${address.port}`, testnet);

const now = () => Math.floor(Date.now() / 1000);
const code = (error: string) => (e: unknown) => e instanceof MeridioError && e.code === error;

async function send(sent: SentPass, { files, ...options }: ShareOptions & { files: File[] }) {
  return meridio.publish(sent, await meridio.store(files), options);
}

async function timed<T>(label: string, work: Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await work;
  console.log(`✔ ${label}: ${((performance.now() - start) / 1000).toFixed(1)}s`);
  return result;
}

/** Signs the way a phone's passkey does, without the phone. */
async function passkeyAccount(): Promise<{ salt: Bytes; account: Account; payer: Payer }> {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const salt = random(32);
  const account = await meridio.createAccount(salt, new Uint8Array(publicKey.export({ type: "spki", format: "der" }).subarray(-65)));
  const sign = async (payload: Bytes) => {
    const clientData = utf8(`{"type":"webauthn.get","challenge":"${toBase64Url(payload)}","origin":"http://localhost"}`);
    const deviceData = concat(random(32), Uint8Array.of(0x05, 0, 0, 0, 1));
    const signed = concat(deviceData, createHash("sha256").update(clientData).digest());
    return passkeySignature(deviceData, clientData, createSign("sha256").update(signed).sign(privateKey));
  };
  return { salt, account, payer: { address: account.address, sign } };
}

const XLM = 10_000_000n;

async function until(done: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; !(await done()); tries++) {
    assert.ok(tries < 60, "waited too long");
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/** Two people who don't trust each other: a deal, two stages, one change request, one silence and one refund. */
async function wholeDeal(): Promise<void> {
  const [maker, client, stranger] = await Promise.all([passkeyAccount(), passkeyAccount(), passkeyAccount()]);
  const balances = async () => [await meridio.balance(client.payer.address), await meridio.balance(maker.payer.address)];
  const agreement = { title: "Logo", scope: "One logo, two rounds", maker: "Asha", client: "Ben", stages: ["Draft", "Final", "Extra"] };
  const terms = { deposit: 10n * XLM, stages: [20n * XLM, 30n * XLM, 5n * XLM], lasts: 75, review: 20, signBy: now() + 600, agreement };
  const secret = toBase64Url(await timed("offer a deal", meridio.deals.offer(terms, maker.payer)));
  const look = () => meridio.deals.look(secret);

  const offer = await look();
  assert.equal(offer.agreement.scope, agreement.scope);
  assert.equal(offer.signed, undefined);
  await assert.rejects(meridio.deals.sign(offer, client.payer), code("too-little"));
  const start = await meridio.topUp(client.payer.address);
  const waiting = meridio.deals.look(secret, offer.version);
  const { tx } = await timed("the client signs: deposit paid, the rest held", meridio.deals.sign(offer, client.payer));
  console.log(`  https://stellar.expert/explorer/testnet/tx/${tx}`);
  assert.equal((await waiting).signed?.held, 55n * XLM, "the maker's screen updates by itself");
  assert.deepEqual(await balances(), [start - 65n * XLM, 10n * XLM]);
  await assert.rejects(meridio.deals.sign(offer, stranger.payer), MeridioError);

  const draft = new File([crypto.getRandomValues(new Uint8Array(60_000))], "draft.png", { type: "image/png" });
  await assert.rejects(meridio.deals.deliver(await look(), [draft], "", stranger.payer), MeridioError);
  await timed("deliver a locked file", meridio.deals.deliver(await look(), [draft], "First look", maker.payer));
  let deal = await look();
  let [delivery] = deal.deliveries;
  assert.equal(delivery?.envelope.about.files[0]?.name, "draft.png");
  await assert.rejects(meridio.deals.open(delivery), code("needs-payment"));
  await assert.rejects(meridio.deals.accept(deal, delivery, maker.payer), MeridioError);
  await timed("the client asks for changes", meridio.deals.askChanges(deal, delivery, "Bigger, please", client.payer));
  deal = await look();
  assert.equal(deal.deliveries[0]?.changes, "Bigger, please");
  assert.equal(deal.deliveries[0]?.half, undefined);
  assert.deepEqual(await balances(), [start - 65n * XLM, 10n * XLM]);

  await meridio.deals.deliver(deal, [draft], "Bigger", maker.payer);
  deal = await look();
  const accepted = await timed("accept: pays and unlocks together", meridio.deals.accept(deal, deal.deliveries[1]!, client.payer));
  console.log(`  https://stellar.expert/explorer/testnet/tx/${accepted.tx}`);
  deal = await look();
  delivery = deal.deliveries[1]!;
  const [file] = await meridio.deals.open(delivery);
  assert.deepEqual(new Uint8Array(await file!.arrayBuffer()), new Uint8Array(await draft.arrayBuffer()));
  assert.equal(deal.deliveries[0]?.half, undefined, "the refused draft stays locked");
  assert.deepEqual(await balances(), [start - 65n * XLM, 30n * XLM]);

  await meridio.deals.deliver(deal, [draft], "Final", maker.payer);
  // Pretends a minute has passed for the keeper. Stellar's own clock still decides.
  const sweep = async () => {
    database.exec("UPDATE deals SET check_at = 0 WHERE check_at IS NOT NULL");
    await deals.sweep();
  };
  await timed("silence pays the maker", until(async () => (await sweep(), (await look()).signed?.paid === 2)));
  await timed("lateness refunds the client", until(async () => (await sweep(), (await look()).signed?.held === 0n)));
  assert.deepEqual(await balances(), [start - 60n * XLM, 60n * XLM]);

  const early = toBase64Url(await meridio.deals.offer({ ...terms, lasts: 3600 }, maker.payer));
  await meridio.deals.sign(await meridio.deals.look(early), client.payer);
  const ending = await meridio.deals.look(early);
  assert.equal((await meridio.deals.split(ending, 15n * XLM, client.payer)).tx, undefined);
  await timed("both agree to stop early", meridio.deals.split(ending, 15n * XLM, maker.payer));
  assert.deepEqual(await balances(), [start - 85n * XLM, 85n * XLM]);

  const regret = toBase64Url(await meridio.deals.offer({ ...terms, deposit: 1n }, maker.payer));
  const gone = await meridio.deals.look(regret);
  await timed("take an offer back", meridio.deals.withdraw(gone, maker.payer));
  await assert.rejects(meridio.deals.sign(gone, client.payer), code("not-found"));
}

try {
  const photo = crypto.getRandomValues(new Uint8Array(60_000));
  const big = new Uint8Array(5_000_000).map((_, i) => i % 251);
  const files = [new File([photo], "photo.jpg", { type: "image/jpeg" }), new File([big], "video.mp4", { type: "video/mp4" })];

  const { pass, sent } = meridio.newPass();
  // The receiver scans first, while the sender is still uploading.
  const looking = meridio.look(sent.secret);
  const { tx } = await timed("send 5 MB and confirm on Stellar", send(sent, { files, note: "Hello", endsAt: now() + 3600, opens: 1 }));
  console.log(`  https://stellar.expert/explorer/testnet/tx/${tx}`);
  const incoming = await timed("receiver sees the note", looking);
  assert.equal(incoming.envelope?.about.note, "Hello");

  const phone = boxKeys();
  const opened = await timed("open on one device", meridio.open(incoming, phone));
  console.log(`  https://stellar.expert/explorer/testnet/tx/${opened.tx}`);
  assert.deepEqual(opened.files.map((f) => f.name), ["photo.jpg", "video.mp4"]);
  assert.deepEqual(new Uint8Array(await opened.files[0]!.arrayBuffer()), photo);
  assert.deepEqual(new Uint8Array(await opened.files[1]!.arrayBuffer()), big);

  await timed("open again on the same device", meridio.open(incoming, phone));
  await assert.rejects(meridio.open(incoming, boxKeys()), code("used"));
  console.log("✔ a second device is refused");

  const race = meridio.newPass().sent;
  await send(race, { files: files.slice(0, 1), endsAt: now() + 3600, opens: 1 });
  const prize = await meridio.look(race.secret);
  const results = await Promise.allSettled([1, 2, 3].map(() => meridio.open(prize, boxKeys())));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(results.every((r) => r.status === "fulfilled" || code("used")(r.reason)));
  console.log("✔ three devices race, exactly one wins");

  const short = meridio.newPass().sent;
  const endsAt = now() + 25;
  await send(short, { files: files.slice(0, 1), endsAt, opens: 5 });
  const brief = await meridio.look(short.secret);
  const early = boxKeys();
  await meridio.open(brief, early);
  await new Promise((resolve) => setTimeout(resolve, (endsAt - now() + 8) * 1000));
  await assert.rejects(meridio.open(brief, early), code("ended"));
  await assert.rejects(meridio.open(brief, boxKeys()), code("ended"));
  console.log("✔ a copied pass fails after the end date");

  const regret = meridio.newPass().sent;
  await send(regret, { files: files.slice(0, 1), endsAt: now() + 3600, opens: 5 });
  const gone = await meridio.look(regret.secret);
  await timed("cancel", meridio.cancel(regret));
  await assert.rejects(meridio.open(gone), code("not-found"));
  console.log("✔ a cancelled pass can't be opened");

  const seller = await timed("make a passkey account", passkeyAccount());
  const buyer = await passkeyAccount();
  const thief = await passkeyAccount();
  const price = 25n * XLM;
  const forSale = meridio.newPass().sent;
  const sale = { price, seller: seller.account.address };
  await send(forSale, { files: files.slice(0, 1), endsAt: now() + 3600, opens: 1, sale });
  const offer = await meridio.look(forSale.secret);
  assert.equal(offer.price, price);
  const buyerDevice = boxKeys();
  await assert.rejects(meridio.open(offer, buyerDevice), code("needs-payment"));
  await assert.rejects(meridio.open(offer, buyerDevice, buyer.payer), code("too-little"));
  const before = await meridio.topUp(buyer.account.address);
  const forged = { address: buyer.payer.address, sign: thief.payer.sign };
  await assert.rejects(meridio.open(offer, buyerDevice, forged), MeridioError);
  console.log("✔ a paid file stays shut without money, and with someone else's passkey");
  const bought = await timed("pay and open", meridio.open(offer, buyerDevice, buyer.payer));
  console.log(`  https://stellar.expert/explorer/testnet/tx/${bought.tx}`);
  assert.deepEqual(new Uint8Array(await bought.files[0]!.arrayBuffer()), photo);
  assert.equal(await meridio.balance(seller.account.address), price);
  assert.equal(await meridio.balance(buyer.account.address), before - price);
  await meridio.open(offer, buyerDevice);
  await assert.rejects(meridio.open(offer, boxKeys(), buyer.payer), code("used"));
  console.log("✔ the seller has the money, the buyer can open it again, and nobody else can buy it");

  const fresh = Keypair.random().publicKey();
  const left = await timed("send money out to a brand new address", meridio.sendMoney(seller.payer, fresh, 20n * XLM));
  assert.equal(left, 5n * XLM);

  const wallet = Keypair.random();
  const walletPayer: Payer = {
    address: wallet.publicKey(),
    sign: async (payload) => walletSignature(wallet.publicKey(), wallet.sign(payload as never)),
  };
  assert.equal(await meridio.balance(wallet.publicKey()), 0n, "a wallet nobody has paid into yet");
  await meridio.topUp(wallet.publicKey());
  const second = meridio.newPass().sent;
  await send(second, { files: files.slice(0, 1), endsAt: now() + 3600, opens: 1, sale });
  await timed("pay from an ordinary Stellar wallet", meridio.open(await meridio.look(second.secret), boxKeys(), walletPayer));
  assert.equal(await meridio.balance(seller.account.address), 5n * XLM + price);

  const laptop = boxKeys();
  const waiting = meridio.received(laptop);
  await meridio.handTo(laptop.public, pass.secret);
  const [first] = await waiting;
  assert.equal(first?.secret, sent.secret);
  console.log("✔ a phone hands a pass to a laptop");

  await meridio.handTo(laptop.public, random(32));
  await meridio.handTo(laptop.public, random(5));
  const later = await meridio.received(laptop, first.at);
  assert.deepEqual(later.map((note) => note.secret?.length), [43, undefined]);
  assert.equal((await meridio.received(laptop)).length, 3, "reading doesn't delete anything");
  console.log("✔ files sent while the laptop was off are waiting, and junk is ignored");

  await timed("the whole deal", wholeDeal());
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
