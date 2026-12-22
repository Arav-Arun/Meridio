// Checks on testnet that access really ends: after deleting, moving, handing over and closing a sale. Needs a server
// that is already running (pnpm run dev).
import assert from "node:assert/strict";
import { Chain, fromHex, toCid } from "@meridio/core";
import { API, connect, DAY, memory, network, now, refused, step, tag, text, verifiedHistory, wallet } from "./live-helpers.ts";

const [ana, rahul, cara] = [connect(), connect(), connect()];
const [anaKey, rahulKey, caraKey] = [await wallet(), await wallet(), await wallet()];
const viewer = { role: "viewer", until: now() + DAY } as const;
const price = 10_000_000n;

await step("Three people get a drive", () =>
  Promise.all(([[ana, anaKey, "ana"], [rahul, rahulKey, "rahul"], [cara, caraKey, "cara"]] as const).map(async ([drive, key, name]) => (await drive.signIn(key), await drive.claimName(`${name}-${tag}`)))));
const [friend, other] = await Promise.all([ana.findPerson(`rahul-${tag}`), ana.findPerson(`cara-${tag}`)]);

/** The unencrypted part of a folder's newest document, as our server and anyone else can read it. */
async function publicPart(id: string): Promise<{ open?: string[]; listing?: object }> {
  const { folder } = await new Chain(network).drive("view", { id: fromHex(id, 32), who: ana.me!.account });
  return (await fetch(`${API}/blocks/${toCid(new Uint8Array(folder.content))}`)).json() as Promise<{ open?: string[]; listing?: object }>;
}
const offerOf = { price, token: network.usdc, days: 30, payees: [{ to: ana.me!.account, percent: 100 }] };

await step("A folder opens with any two keepers, and saves with two as well", async () => {
  const folder = await ana.createFolder(ana.home, "Sturdy");
  await ana.upload(folder.id, [text("Still here", "Note.txt")]);
  await ana.share({ folder: folder.id }, friend, { ...viewer, role: "editor" });
  for (const down of [0, 1, 2]) {
    const keepers = network.keepers.map((url, i) => (i === down ? "http://localhost:1" : url));
    const phone = connect(memory(), { ...network, keepers });
    await phone.signIn(rahulKey);
    const [note] = (await phone.page(folder.id)).files;
    assert.equal(await (await phone.download(note!)).text(), "Still here");
    await phone.upload(folder.id, [text("Added", `Without ${down}.txt`)]);
  }
  assert.equal((await ana.page(folder.id)).files.length, 4);
  const alone = connect(memory(), { ...network, keepers: [network.keepers[0]!, "http://localhost:1", "http://localhost:2"] });
  await alone.signIn(rahulKey);
  await assert.rejects(alone.page(folder.id), refused("unavailable"));
  await ana.deleteFolder(folder);
});

await step("Deleting a folder ends access to what was shared inside it", async () => {
  const trip = await ana.createFolder(ana.home, "Trip");
  const inner = await ana.createFolder(trip.id, "Bookings");
  await ana.upload(inner.id, [text("Room 12", "Hotel.txt")]);
  const [hotel] = (await ana.page(inner.id)).files;
  await ana.share({ folder: inner.id }, friend, viewer);
  const { link } = await ana.createLink({ folder: inner.id, file: hotel!.id }, viewer);
  const visitor = connect();
  const opened = await visitor.openLink(link);
  assert.equal(opened.files.length, 1);
  assert.equal((await rahul.page(inner.id)).files.length, 1);
  assert.equal((await ana.openInside(trip.id)).length, 2);
  await ana.deleteFolder(trip);
  await assert.rejects(rahul.page(inner.id), refused("no-access"));
  await assert.rejects(visitor.openLink(link), refused("no-access"));
  await assert.rejects(opened.files[0]!.load(), refused("no-access"));
  assert.equal((await ana.sharedThings()).length, 0);
});

await step("A moved file leaves the old folder's people behind, and keeps its own", async () => {
  const [from, to] = [await ana.createFolder(ana.home, "Old team"), await ana.createFolder(ana.home, "New team")];
  await ana.upload(from.id, [text("Plan one", "Plan.txt")]);
  const [plan] = (await ana.page(from.id)).files;
  await ana.share({ folder: from.id }, friend, viewer);
  await ana.share({ folder: from.id, file: plan!.id }, other, viewer);
  const alone = (await rahul.page(from.id)).files[0]!.alone!;
  // Rahul gets in through the folder, and remembers this file's key half from now on.
  assert.equal((await rahul.page(alone)).files.length, 1);
  await ana.move(from.id, to.id, [plan!.id]);
  await ana.upload(to.id, [text("Plan two", "Plan.txt")]);
  await assert.rejects(rahul.page(alone), refused("no-access"));
  const [newest] = (await cara.page(alone)).files;
  assert.equal(await (await cara.download(newest!)).text(), "Plan two");
});

await step("A moved folder does the same, with everything in it", async () => {
  const [from, to] = [await ana.createFolder(ana.home, "Office"), await ana.createFolder(ana.home, "Archive")];
  const reports = await ana.createFolder(from.id, "Reports");
  await ana.upload(reports.id, [text("Q4", "Q4.txt")]);
  await ana.share({ folder: from.id }, friend, viewer);
  await ana.share({ folder: reports.id }, other, viewer);
  assert.equal((await rahul.page(reports.id)).files.length, 1);
  await ana.moveFolder(reports, to.id);
  await assert.rejects(rahul.page(reports.id), refused("no-access"));
  assert.equal((await cara.page(reports.id)).files.length, 1);
  assert.deepEqual((await ana.page(to.id)).folders.map(({ name }) => name), ["Reports"]);
  assert.equal((await ana.page(from.id)).folders.length, 0);
  await assert.rejects(ana.moveFolder((await ana.page(to.id)).folder, reports.id), refused("refused"));
});

await step("A link to a folder opens the folders inside it", async () => {
  const album = await ana.createFolder(ana.home, "Album");
  await ana.upload(album.id, [text("Sunset", "Beach.txt")]);
  const goa = await ana.createFolder(album.id, "Goa");
  await ana.upload(goa.id, [text("Fort", "Fort.txt")]);
  const hidden = await ana.createFolder(album.id, "Only me", "folder", false);
  await ana.upload(hidden.id, [text("Diary", "Diary.txt")]);
  const { files } = await connect().openLink((await ana.createLink({ folder: album.id }, viewer)).link);
  assert.deepEqual(files.map(({ path, name }) => [...path, name].join("/")), ["Beach.txt", "Goa/Fort.txt"]);
  assert.equal(await (await files[1]!.load()).text(), "Fort");
});

await step("Cara and Rahul get test money", () => Promise.all([cara.topUp(), rahul.topUp()]));

await step("A sale that ended leaves nothing open, unless somebody paid", async () => {
  const course = await ana.createFolder(ana.home, "Course");
  const week = await ana.createFolder(course.id, "Week 1");
  await ana.upload(course.id, [text("Intro", "Intro.txt")]);
  await ana.upload(week.id, [text("Lesson", "Lesson.txt")]);
  await ana.sell({ folder: course.id }, { ...offerOf, listing: { title: "Course", about: "" } });
  const quote = await cara.forSale(course.id);
  assert.equal(quote.listing.files, 2);
  assert((await publicPart(course.id)).open);
  await verifiedHistory(ana, course.id);
  await ana.stopSelling(course.id);
  assert.deepEqual([(await publicPart(course.id)).open, (await publicPart(course.id)).listing], [undefined, undefined]);
  await assert.rejects(cara.buy(caraKey, quote));

  await ana.sell({ folder: course.id }, { ...offerOf, listing: { title: "Course", about: "" } });
  await cara.buy(caraKey, await cara.forSale(course.id));
  await verifiedHistory(ana, course.id);
  await ana.stopSelling(course.id);
  const left = await publicPart(course.id);
  assert(left.open && !left.listing);
  // On a device that has never opened it, so Half A has to come from the keeper.
  const phone = connect();
  await phone.signIn(caraKey);
  assert.equal((await phone.page(week.id)).files.length, 1);
});

await step("A sale inside a folder ends when the folder gets a new owner", async () => {
  const shop = await ana.createFolder(ana.home, "Shop");
  const item = await ana.createFolder(shop.id, "Poster");
  await ana.upload(item.id, [text("Art", "Poster.txt")]);
  await ana.sell({ folder: item.id }, { ...offerOf, listing: { title: "Poster", about: "" } });
  const quote = await cara.forSale(item.id);
  await ana.offerOwnership(anaKey, shop.id, friend);
  await rahul.acceptOwnership(rahulKey, shop.id);
  const before = await ana.balance(network.usdc);
  await assert.rejects(cara.buy(caraKey, quote));
  assert.equal(await ana.balance(network.usdc), before);
  assert.equal((await rahul.page(item.id)).folder.role, "owner");
});

await step("A ninth device signs in, and the first one is asked to sign in again", async () => {
  const first = memory();
  const oldest = connect(first);
  await oldest.signIn(rahulKey);
  for (let i = 0; i < 8; i++) await connect().signIn(rahulKey);
  await assert.rejects(oldest.createFolder(oldest.home, "Too late"), refused("key-refused"));
  assert.equal(await connect(first).restore(), null);
});

await step("Ten quick assistant jobs all get a key", async () => {
  const folder = await ana.createFolder(ana.home, "Busy");
  for (let i = 0; i < 10; i++) await ana.withAssistant({ actions: ["commit"], folders: [folder.id], uses: 1 }, async () => undefined);
  await ana.withAssistant({ actions: ["commit"], folders: [folder.id], uses: 1 }, (assistant) => assistant.upload(folder.id, [text("Done", "Last.txt")]));
  assert.equal((await ana.page(folder.id)).files.length, 1);
});
console.log("Everything that should be closed is closed.");
