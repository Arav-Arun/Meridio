import assert from "node:assert/strict";
import { test } from "node:test";
import { type Branch, type DeviceStore, DriveError, type FileEntry, type Folder } from "@meridio/core";
import { labelFor } from "../src/group.ts";
import { Library } from "../src/library.ts";

const me = { account: "C", name: "ada" };
const folder = (id: string, name: string): Folder => ({ id, name, kind: "folder", parent: null, role: "owner", until: null, owner: "C", version: 1, guarded: false, follows: true });
const file = (id: string, name: string, version = 1): FileEntry => ({ id, folder: "home", name, type: "text/plain", size: 1, version, at: 1_780_000_000, by: me, alone: null });

function memory(): DeviceStore {
  const values = new Map<string, Uint8Array>();
  return { get: async (key) => values.get(key) ?? null, set: async (key, value) => void values.set(key, value), delete: async (key) => void values.delete(key) };
}

/** A stand-in for the real model: one number per topic, and one for texts about none of them. */
const TOPICS = [/job|internship|employ|salary/, /bank|tax|money|financial/, /holiday|train|travel/];
const embed = async (texts: string[]) => texts.map((text) => {
  const about = TOPICS.map((topic) => Number(topic.test(text.toLowerCase())));
  return Float32Array.from([...about, about.includes(1) ? 0 : 1]);
});

const texts: Record<string, string> = { a: "We are happy to offer you an internship", b: "Opening balance at the bank", c: "Train at 9" };
const home = (files: FileEntry[]): Branch[] => [{ folder: folder("home", "My drive"), path: [], files }, { folder: folder("p", "Project"), path: [], files: [] }];

test("finds files by name, by what's inside and by meaning", async () => {
  const library = new Library(memory(), async ({ id }) => texts[id]!, embed);
  await library.sync(home([file("a", "Northwind.txt"), file("b", "Statement 04.txt"), file("c", "Notes.txt")]), "home");
  const first = async (query: string) => (await library.search(query))[0]?.entry.name;
  assert.equal(await first("statement"), "Statement 04.txt");
  assert.equal(await first("offer"), "Northwind.txt");
  assert.equal(await first("money matters"), "Statement 04.txt");
  assert.equal(await first("project folder"), "Project");
  assert.equal((await library.search("internship"))[0]?.quote, "We are happy to offer you an internship");
  assert.equal(library.entries.some(({ name }) => name === "My drive"), false);
});

test("understands questions and everyday words", async () => {
  const paper: Record<string, string> = { a: "Total due: 24,000 rupees", b: "The client likes the second logo", c: "Subject, Grade. Maths, A" };
  const library = new Library(memory(), async ({ id }) => paper[id]!, embed);
  await library.sync(home([file("a", "Invoice 014.txt"), file("b", "Logo feedback.txt"), file("c", "Sem 4.csv")]), "home");
  const first = async (query: string) => (await library.search(query))[0]?.entry.name;
  assert.equal(await first("how much do they owe me?"), "Invoice 014.txt");
  assert.equal(await first("what were my exam results"), "Sem 4.csv");
  assert.equal(await first("which logos do they like"), "Logo feedback.txt");
});

test("reads each version once and forgets what can't be opened any more", async () => {
  const store = memory();
  const read: string[] = [];
  const open = () => new Library(store, async ({ id, version }) => (read.push(`${id}${version}`), texts[id]!), embed);
  await open().sync(home([file("a", "Offer.txt"), file("b", "Bank.txt")]), "home");
  const later = open();
  await later.sync(home([file("a", "Offer.txt", 2)]), "home");
  assert.deepEqual(read, ["a1", "b1", "a2"]);
  assert.deepEqual(await later.search("bank"), []);
  assert.equal(new TextDecoder().decode((await store.get("library"))!).includes("Opening balance"), false);
});

test("reads a group from a file's name first, then from its contents", () => {
  const entry = (name: string, text = "") => ({ key: "", folder: folder("home", ""), file: file("x", name), name, path: [], text, vectors: [] });
  assert.equal(labelFor(entry("Maths sem-3.pdf"), "semester"), "Semester 3");
  assert.equal(labelFor(entry("Marks.pdf", "Results for the 4th semester"), "semester"), "Semester 4");
  assert.equal(labelFor(entry("Semester II notes.txt"), "semester"), "Semester 2");
  assert.equal(labelFor(entry("Invoice client Northwind.txt"), "client"), "Client Northwind");
  assert.equal(labelFor(entry("Tax 2024.txt"), "year"), "2024");
  assert.equal(labelFor(entry("Photo.txt"), "type"), "Text documents");
  assert.equal(labelFor(entry("Travel.txt"), "semester"), undefined);
});

test("sign-out discards both active and queued indexing work", async () => {
  const store = memory();
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<string>();
  const library = new Library(store, async () => {
    started.resolve();
    return pending.promise;
  }, embed);
  const first = library.sync(home([file("a", "Offer.txt")]), "home");
  await started.promise;
  const queued = library.sync(home([file("b", "Bank.txt")]), "home");
  await library.forget();
  pending.resolve("Old account");
  await Promise.all([first, queued]);
  assert.deepEqual(library.entries, []);
  assert.equal(await store.get("library"), null);
});

test("sign-out clears even a search index write that already started", async () => {
  const store = memory();
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const write = store.set;
  store.set = async (key, value) => {
    started.resolve();
    await finish.promise;
    await write(key, value);
  };
  const library = new Library(store, async () => "Private", embed);
  const indexing = library.sync(home([file("a", "Offer.txt")]), "home");
  await started.promise;
  const clearing = library.forget();
  finish.resolve();
  await Promise.all([indexing, clearing]);
  assert.equal(await store.get("library"), null);
});

test("a file that couldn't be downloaded is read again, and one that can't be read isn't", async () => {
  const store = memory();
  const branches = home([file("a", "Offer.txt"), file("b", "Broken.pdf")]);
  let online = false;
  const asked: string[] = [];
  const library = () => new Library(store, async ({ name }) => {
    asked.push(name);
    if (name === "Broken.pdf") throw new Error("Not a PDF");
    if (!online) throw new DriveError("offline");
    return "Your salary";
  }, embed);
  await library().sync(branches, "home");
  online = true;
  const later = library();
  await later.sync(branches, "home");
  assert.deepEqual(asked, ["Offer.txt", "Broken.pdf", "Offer.txt"]);
  assert.equal(later.entries.find(({ name }) => name === "Offer.txt")?.text, "Your salary");
});
