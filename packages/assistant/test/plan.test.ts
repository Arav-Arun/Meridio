import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccessList, Branch, FileEntry, Folder, SharedThing } from "@meridio/core";
import { Library } from "../src/library.ts";
import { prepare, type World } from "../src/plan.ts";

const NOW = 1_797_300_000;
const ana = { account: "CANA", name: "ana" };
const rahul = { account: "CRAHUL", name: "rahul" };
const folder = (id: string, name: string): Folder => ({ id, name, kind: "folder", parent: "home", role: "owner", until: null, owner: ana.account, version: 1, guarded: false });
const file = (id: string, name: string, alone: string | null = null): FileEntry => ({ id, folder: "", name, type: "text/plain", size: 1, version: 1, at: NOW, by: ana, alone });

const branches: Branch[] = [
  { folder: folder("home", "My drive"), path: [], files: [] },
  { folder: folder("sem", "Semester 4"), path: [], files: [file("m", "Marksheet.csv")] },
  { folder: folder("int", "Internships"), path: [], files: [file("o", "Offer letter.txt", "alone-o")] },
];
const access: AccessList = { members: [{ id: rahul.account, kind: "person", label: "rahul", role: "viewer", from: 0, until: null }], rule: { tag: "Closed", values: undefined }, sale: null, above: null } as unknown as AccessList;
const things: SharedThing[] = [{ id: "sem", name: "Semester 4", path: [], access }, { id: "alone-o", name: "Offer letter.txt", path: ["Internships"], access }];

/** A drive that answers questions and fails if the planner tries to change anything. */
async function world(): Promise<World> {
  const nowhere = { get: async () => null, set: async () => undefined, delete: async () => undefined };
  const library = new Library(nowhere, async () => "", async () => []);
  await library.sync(branches, "home");
  const drive = { home: "home", me: ana, sharedThings: async () => things, received: async () => [], findPerson: async () => null };
  return { drive, library, branches, here: "home", now: NOW } as unknown as World;
}

const shown = async (what: string) => {
  const plan = await prepare({ do: "access", what }, await world());
  return plan.kind === "access" ? plan.things.map(({ name }) => name) : plan.kind;
};

test("says who can open what was named, and nothing else", async () => {
  assert.deepEqual(await shown("semester 4 folder"), ["Semester 4"]);
  assert.deepEqual(await shown("offer letter"), ["Offer letter.txt"]);
  assert.deepEqual(await shown("internships folder"), ["Offer letter.txt"]);
  assert.deepEqual(await shown("everything"), ["Semester 4", "Offer letter.txt"]);
  assert.equal(await shown("holiday"), "nothing");
});

test("removing somebody only touches what was named, and waits for a yes", async () => {
  const plan = await prepare({ do: "revoke", what: "semester 4 folder", people: ["rahul"] }, await world());
  assert.equal(plan.kind, "confirm");
  assert.deepEqual(plan.kind === "confirm" && plan.options.map(({ id }) => id), ["sem"]);
});

test("sharing finds the person among those already known", async () => {
  const plan = await prepare({ do: "share", what: "marksheet", people: ["rahul"], role: "viewer", until: NOW + 3600 }, await world());
  assert.equal(plan.kind, "confirm");
  assert.equal(plan.kind === "confirm" && plan.title, "Share with rahul");
});
