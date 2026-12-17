// Runs a whole story on testnet with two new people, through a server that is already running (pnpm run dev).
// It uses the same client as the website, so whatever passes here works there.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { Chain, rescue, Role, sharingOf, viewAs } from "@meridio/core";
import { Library, prepare, understand } from "../../../packages/assistant/src/index.ts";
import { connect, DAY, memory, network, now, refused, removePerson, step, tag, text, verifiedHistory, wallet } from "./live-helpers.ts";

const [ana, rahul] = [connect(), connect()];
const [anaKey, rahulKey] = [await wallet(), await wallet()];
const evidence: { case: string; tx: string; folder: string }[] = [];

await step("Both sign in without owning any XLM", () => Promise.all([ana.signIn(anaKey), rahul.signIn(rahulKey)]));
await step("Both take a name and get a drive", () => Promise.all([ana.claimName(`ana-${tag}`), rahul.claimName(`rahul-${tag}`)]));
await step("Ana revokes a second device and its saved session is rejected", async () => {
  const saved = memory();
  const laptop = connect(saved);
  await laptop.signIn(anaKey);
  const another = (await ana.devices()).find((device) => !device.current);
  assert(another);
  assert.equal((await laptop.restore())?.account, ana.me!.account);
  await ana.revokeDevice(anaKey, another.id);
  assert.equal(await connect(saved).restore(), null);
});

const work = await step("Ana makes a folder", () => ana.createFolder(ana.home, "Work"));
await step("Ana uploads two files", () => ana.upload(work.id, [text("You are hired", "Offer letter.txt"), text("My notes", "Notes.txt")]));
const [offer, notes] = (await ana.page(work.id)).files;
assert(offer && notes);

const friend = await ana.findPerson(`@rahul-${tag}`);
const firstTx = await step("Ana shares the offer letter alone", () => ana.share({ folder: work.id, file: offer.id }, friend, { role: "viewer", until: now() + DAY }));
const shared = await step("Rahul finds it", async () => {
  for (let attempt = 0; attempt < 30; attempt++) {
    const [item] = await rahul.received();
    if (item) return item;
    await sleep(1000);
  }
  throw new Error("The indexer didn't pick up the shared file in time");
});
assert.equal(shared.folder.name, "Offer letter.txt");
assert((await verifiedHistory(ana, shared.folder.id)).entries.some((entry) => entry.tx === firstTx && entry.action.tag === "Shared"));
await step("Stellar doesn't say that it was Rahul, and only Ana can tell", async () => {
  const { people } = await sharingOf({ chain: new Chain(network) }, shared.folder.id);
  assert.equal((await viewAs({ chain: new Chain(network) }, shared.folder.id, friend.account)).access.role, Role.None);
  assert.equal(people.length, 1);
  assert(people[0]![0].startsWith("G"));
  const { members } = await ana.accessList(shared.folder.id);
  assert.deepEqual(members.map(({ id, account }) => [id, account]), [[people[0]![0], friend.account]]);
});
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
  const done = await plan.run(plan.chosen);
  assert.equal((await rahul.page(work.id)).folder.role, "editor");
  const history = await verifiedHistory(ana, work.id);
  const entry = history.entries.find((entry) => entry.action.tag === "Shared");
  assert(history.genuine && entry);
  assert.equal(done.shared?.role, "editor");
  assert.equal(done.shared.transactions[0]?.tx, entry.tx);
  evidence.push({ case: "Assistant share", tx: entry.tx, folder: work.id });
});
await assert.rejects(
  ana.withAssistant({ actions: ["share"], folders: [work.id], uses: 1 }, (assistant) => assistant.unshareEveryone(work.id)),
  refused("key-refused"),
);
console.log("✓ Stellar stops the assistant from doing anything else");
await step("Rahul adds a file as an editor", () => rahul.upload(work.id, [text("From Rahul", "Hello.txt")]));
assert.equal((await ana.page(work.id)).files.length, 3);

await step("Ana removes everyone", () => ana.unshareEveryone(work.id));
await assert.rejects(rahul.page(work.id), refused("no-access"));
console.log("✓ Rahul can't open the folder any more");
await step("Ana removes Rahul from the letter", () => removePerson(ana, shared.folder.id, friend));
await assert.rejects(rahul.download(received), refused("no-access"));

const { link, tx: linkTx } = await step("Ana makes a link", () => ana.createLink({ folder: work.id, file: notes.id }, { role: "viewer", until: now() + DAY }));
assert((await verifiedHistory(ana, link.split(".")[0]!)).entries.some((entry) => entry.tx === linkTx && entry.action.tag === "Shared"));
await step("Somebody without an account opens it", async () => {
  const visitor = connect();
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
  const listing = { title: "Research", about: "A paper" };
  const price = 20_000_000n;
  await ana.sell({ folder: research.id }, { price, token: network.usdc, days: 30, payees: [{ to: ana.me!.account, percent: 100 }], listing });
  await assert.rejects(rahul.page(research.id), refused("no-access"));
  await rahul.topUp();
  const funded = await rahul.balance(network.usdc);
  assert(funded >= price);
  const quote = await rahul.forSale(research.id);
  await assert.rejects(rahul.buy(rahulKey, { ...quote, token: network.xlm }), refused("stale"));
  await assert.rejects(rahul.buy(rahulKey, { ...quote, days: 0 }), refused("stale"));
  const tx = await rahul.buy(rahulKey, quote);
  await assert.rejects(rahul.buy(rahulKey, quote), refused("already-open"));
  const { entries, genuine } = await verifiedHistory(rahul, research.id);
  const bought = entries.find((entry) => entry.action.tag === "Bought");
  assert(genuine && bought?.action.tag === "Bought");
  assert.equal(bought.tx, tx);
  assert.equal(Number(bought.action.values[1]), bought.at + 30 * DAY);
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
  for (const [action, label] of [["Shared", "Share"], ["Locked", "End access"], ["Guarded", "Quantum-safe approval"], ["OwnershipTaken", "Transfer ownership"]] as const) {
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
  await removePerson(ana, team.id, friend);
  await assert.rejects(rahul.page(drafts.id), refused("no-access"));
});
await step("Ana's backup opens with her recovery key alone, and with no other", async () => {
  const file = new Uint8Array(await (await ana.backup()).arrayBuffer());
  const { files } = await rescue(file, ana.recoveryKey());
  const draft = files.find(({ path, name }) => [...path, name].join("/") === "Drafts/Readme.txt");
  assert.equal(await (await draft!.load()).text(), "Studio draft");
  await assert.rejects(rescue(file, rahul.recoveryKey()));
});
console.log("Everything worked.");
console.log(JSON.stringify({ network: "Stellar testnet", seller: ana.me, buyer: rahul.me, evidence }));
