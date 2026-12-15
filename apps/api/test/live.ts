// Runs a whole story on testnet with two new people, through a server that is already running (pnpm run dev).
// It uses the same client as the website, so whatever passes here works there.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { Keypair } from "@stellar/stellar-sdk";
import { type DeviceStore, Drive, type DriveErrorCode, isDriveError, type OwnerKey, random, sha256, stellarProof, walletMessage, walletSalt } from "@meridio/core";
import { Library, prepare, understand } from "../../../packages/assistant/src/index.ts";
import { config } from "../src/config.ts";

const { network } = config;
const API = process.env.API ?? "http://localhost:8788";
const DAY = 24 * 60 * 60;
const now = () => Math.floor(Date.now() / 1000);

function memory(): DeviceStore {
  const kept = new Map<string, Uint8Array>();
  return {
    get: async (key) => kept.get(key) ?? null,
    set: async (key, value) => void kept.set(key, value),
    delete: async (key) => void kept.delete(key),
  };
}

/** Signs the way a Stellar wallet does. */
async function wallet(): Promise<OwnerKey> {
  const pair = Keypair.random();
  const sign = (text: string) => new Uint8Array(pair.sign(createHash("sha256").update(`Stellar Signed Message:\n${text}`).digest()));
  const owner = { tag: "Stellar" as const, values: [new Uint8Array(pair.rawPublicKey())] as const };
  return {
    owner,
    salt: await walletSalt(owner),
    secret: await sha256(sign("Unlock my Meridio files")),
    sign: async (payload, says) => stellarProof(says, sign(walletMessage(says, payload))),
  };
}

async function step<T>(name: string, work: () => Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await work();
  console.log(`✓ ${name} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
  return result;
}

const refused = (code: DriveErrorCode) => (error: unknown) => isDriveError(error) && error.code === code;
const text = (content: string, name: string) => ({ name, data: new Blob([content], { type: "text/plain" }) });

async function verifiedHistory(drive: Drive, folder: string) {
  // Transaction confirmation can precede indexing of its event. Give the
  // index time to catch up while requiring a matching ledger hash.
  for (let attempt = 0; attempt < 20; attempt++) {
    const history = await drive.activity(folder);
    if (history.genuine) return history;
    await sleep(1000);
  }
  assert.fail("Indexed history did not match Stellar within 20 seconds");
}

const tag = Buffer.from(random(4)).toString("hex");
const [ana, rahul] = [Drive.connect({ network, apiUrl: API, store: memory() }), Drive.connect({ network, apiUrl: API, store: memory() })];
const [anaKey, rahulKey] = [await wallet(), await wallet()];
const evidence: { case: string; tx: string; folder: string }[] = [];

await step("Both sign in without owning any XLM", () => Promise.all([ana.signIn(anaKey), rahul.signIn(rahulKey)]));
await step("Both take a name and get a drive", () => Promise.all([ana.claimName(`ana-${tag}`), rahul.claimName(`rahul-${tag}`)]));
await step("Ana revokes a second device and its saved session is rejected", async () => {
  const saved = memory();
  const laptop = Drive.connect({ network, apiUrl: API, store: saved });
  await laptop.signIn(anaKey);
  const another = (await ana.devices()).find((device) => !device.current);
  assert(another);
  assert.equal((await laptop.restore())?.account, ana.me!.account);
  await ana.revokeDevice(anaKey, another.id);
  assert.equal(await Drive.connect({ network, apiUrl: API, store: saved }).restore(), null);
});

const work = await step("Ana makes a folder", () => ana.createFolder(ana.home, "Work"));
await step("Ana uploads two files", () => ana.upload(work.id, [text("You are hired", "Offer letter.txt"), text("My notes", "Notes.txt")]));
const [offer, notes] = (await ana.page(work.id)).files;
assert(offer && notes);

const friend = await ana.findPerson(`@rahul-${tag}`);
await step("Ana shares the offer letter alone", () => ana.share({ folder: work.id, file: offer.id }, friend, { role: "viewer", until: now() + DAY }));
const shared = await step("Rahul finds it", async () => {
  for (let attempt = 0; attempt < 30; attempt++) {
    const [item] = await rahul.received();
    if (item) return item;
    await sleep(1000);
  }
  throw new Error("The indexer didn't pick up the shared file in time");
});
assert.equal(shared.folder.name, "Offer letter.txt");
const received = await step("Rahul opens it", async () => {
  const { files } = await rahul.page(shared.folder.id);
  assert.equal(files.length, 1);
  assert.equal(await (await rahul.download(files[0]!)).text(), "You are hired");
  return files[0]!;
});
await assert.rejects(rahul.page(work.id), refused("no-access"));
console.log("✓ Rahul can't open the folder around it");

await step("Ana uploads a new version, and Rahul sees it", async () => {
  await ana.upload(work.id, [text("You are hired, with a raise", "Offer letter.txt")]);
  const { files } = await rahul.page(shared.folder.id);
  assert.equal(await (await rahul.download(files[0]!)).text(), "You are hired, with a raise");
  assert.equal((await ana.versions(files[0]!)).length, 2);
});
await step("Ana checks an old copy against it", async () => {
  assert.equal((await ana.checkCopy(offer, new Blob(["You are hired"])))?.version, 1);
  assert.equal(await ana.checkCopy(offer, new Blob(["You are fired"])), null);
});

await step("A typed command previews its plan and shares only after approval", async () => {
  const command = `Share Work with ${friend.name!} as an editor for a day`;
  const [intent] = understand(command);
  assert(intent?.do === "share");
  const branches = await ana.everything();
  const library = new Library(memory(), async () => "", async () => []);
  await library.sync(branches, ana.home);
  const plan = await prepare(intent, { drive: ana, library, branches, here: work.id, owner: async () => anaKey });
  assert(plan.kind === "confirm");
  await assert.rejects(rahul.page(work.id), refused("no-access"));
  await plan.run(plan.chosen);
  assert.equal((await rahul.page(work.id)).folder.role, "editor");
  const history = await verifiedHistory(ana, work.id);
  const entry = history.entries.find((entry) => entry.action.tag === "Shared");
  assert(history.genuine && entry);
  evidence.push({ case: "Assistant share", tx: entry.tx, folder: work.id });
});
await assert.rejects(
  ana.withAssistant({ actions: ["share"], folders: [work.id], uses: 1 }, (assistant) => assistant.unshareEveryone(work.id)),
  refused("refused"),
);
console.log("✓ Stellar stops the assistant from doing anything else");
await step("Rahul adds a file as an editor", () => rahul.upload(work.id, [text("From Rahul", "Hello.txt")]));
assert.equal((await ana.page(work.id)).files.length, 3);

await step("Ana removes everyone", () => ana.unshareEveryone(work.id));
await assert.rejects(rahul.page(work.id), refused("no-access"));
console.log("✓ Rahul can't open the folder any more");
await step("Ana removes Rahul from the letter", () => ana.unshare(shared.folder.id, [{ id: friend.account, kind: "person" }]));
await assert.rejects(rahul.download(received), refused("no-access"));

const link = await step("Ana makes a link", () => ana.shareByLink({ folder: work.id, file: notes.id }, { role: "viewer", until: now() + DAY }));
await step("Somebody without an account opens it", async () => {
  const visitor = Drive.connect({ network, apiUrl: API, store: memory() });
  const { files } = await visitor.openLink(link);
  assert.equal(await (await files[0]!.load()).text(), "My notes");
});

await step("Ana sorts her files into folders", async () => {
  const { files } = await ana.page(work.id);
  const groups = await ana.planGroups(work.id, [{ name: "Letters", files: [files[0]!.id] }, { name: "Other", files: [files[2]!.id] }]);
  await ana.organize(work.id, groups);
  const page = await ana.page(work.id);
  assert.deepEqual(page.folders.map((folder) => folder.name).sort(), ["Letters", "Other"]);
  assert.equal(page.files.length, 1);
});

await step("Ana moves the notes and opens them in their new folder", async () => {
  const destination = (await ana.page(work.id)).folders.find((folder) => folder.name === "Other");
  assert(destination);
  await ana.move(work.id, destination.id, [notes.id]);
  assert.equal((await ana.page(work.id)).files.length, 0);
  const moved = (await ana.page(destination.id)).files.find((file) => file.name === notes.name);
  assert(moved);
  assert.equal(await (await ana.download(moved)).text(), "My notes");
});

await step("Rahul buys Ana's research for 2 test USDC", async () => {
  const research = await ana.createFolder(ana.home, "Research");
  await ana.upload(research.id, [text("Secret findings", "Paper.txt")]);
  const listing = { title: "Research", about: "A paper", files: 1, bytes: 15 };
  const price = 20_000_000n;
  await ana.sell({ folder: research.id }, { price, token: network.usdc, days: 30, payees: [{ to: ana.me!.account, percent: 100 }], listing });
  await assert.rejects(rahul.page(research.id), refused("no-access"));
  await rahul.topUp();
  const funded = await rahul.balance(network.usdc);
  assert(funded >= price);
  const quote = await rahul.forSale(research.id);
  await assert.rejects(rahul.buy(rahulKey, { ...quote, token: network.xlm }), refused("stale"));
  await assert.rejects(rahul.buy(rahulKey, { ...quote, days: 0 }), refused("stale"));
  await rahul.buy(rahulKey, quote);
  const { entries, genuine } = await verifiedHistory(rahul, research.id);
  const bought = entries.find((entry) => entry.action.tag === "Bought");
  assert(genuine && bought);
  evidence.push({ case: "Purchase", tx: bought.tx, folder: research.id });
  const { files } = await rahul.page(research.id);
  assert.equal(await (await rahul.download(files[0]!)).text(), "Secret findings");
  assert.equal(await ana.balance(network.usdc), price);
  assert.equal(await rahul.balance(network.usdc), funded - price);
});

await step("Ana protects a folder with a quantum-safe signature and still shares it", async () => {
  await ana.setGuard(anaKey, work.id, true);
  await ana.share({ folder: work.id }, friend, { role: "viewer", until: null });
  assert.equal((await rahul.page(work.id)).folder.guarded, true);
});
await step("Ana gives the folder to Rahul", async () => {
  await ana.offerOwnership(anaKey, work.id, friend);
  await rahul.acceptOwnership(rahulKey, work.id);
  assert.equal((await rahul.page(work.id)).folder.role, "owner");
  // One Rahul has never opened, so nothing about it is remembered on his side.
  const album = await ana.createFolder(ana.home, "Album");
  await ana.upload(album.id, [text("Beach", "Goa.txt")]);
  await ana.offerOwnership(anaKey, album.id, friend);
  await rahul.acceptOwnership(rahulKey, album.id);
  const { folders } = await rahul.page(rahul.home);
  assert.deepEqual(folders.map(({ name }) => name).sort(), ["Album", work.name].sort());
  const { files } = await rahul.page(album.id);
  assert.equal(await (await rahul.download(files[0]!)).text(), "Beach");
  await assert.rejects(ana.page(album.id), refused("no-access"));
});

await step("The history matches what Stellar vouches for", async () => {
  const { entries, genuine } = await verifiedHistory(rahul, work.id);
  assert(genuine);
  for (const [action, label] of [["Shared", "Share"], ["Locked", "End access"], ["OwnershipTaken", "Transfer ownership"]] as const) {
    const entry = entries.find((entry) => entry.action.tag === action);
    if (entry) evidence.push({ case: label, tx: entry.tx, folder: work.id });
  }
  console.log(`  ${entries.length} entries: ${entries.map((entry) => entry.action.tag).reverse().join(", ")}`);
});
await step("Team membership grants access and revoking membership ends it", async () => {
  const team = await ana.createFolder(ana.home, "Studio", "team");
  const drafts = await ana.createFolder(ana.home, "Drafts");
  await ana.upload(drafts.id, [text("Studio draft", "Readme.txt")]);
  await ana.share({ folder: team.id }, friend, { role: "viewer", until: now() + DAY });
  await ana.shareWithTeam({ folder: drafts.id }, team.id, { role: "viewer", until: now() + DAY });
  const { files } = await rahul.page(drafts.id);
  assert.equal(await (await rahul.download(files[0]!)).text(), "Studio draft");
  await assert.rejects(rahul.upload(drafts.id, [text("Blocked", "Blocked.txt")]), refused("no-access"));
  const history = await verifiedHistory(ana, drafts.id);
  const entry = history.entries.find((entry) => entry.action.tag === "SharedWithTeam");
  assert(history.genuine && entry);
  evidence.push({ case: "Team share", tx: entry.tx, folder: drafts.id });
  await ana.unshare(team.id, [{ id: friend.account, kind: "person" }]);
  await assert.rejects(rahul.page(drafts.id), refused("no-access"));
});
console.log("Everything worked.");
console.log(JSON.stringify({ network: "Stellar testnet", seller: ana.me, buyer: rahul.me, evidence }));
