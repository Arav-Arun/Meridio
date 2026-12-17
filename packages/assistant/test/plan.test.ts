import assert from "node:assert/strict";
import { test } from "node:test";
import { type AccessList, type Branch, DriveError, type FileEntry, type Folder, type Limit, type Person, type SharedThing } from "@meridio/core";
import type { Intent } from "../src/intent.ts";
import { Library } from "../src/library.ts";
import { prepare, type World } from "../src/plan.ts";
import { understand } from "../src/understand.ts";

const NOW = Math.floor(Date.now() / 1000);
const ana = { account: "CANA", name: "ana" };
const rahul = { account: "CRAHUL", name: "rahul" };
const folder = (id: string, name: string): Folder => ({ id, name, kind: "folder", parent: "home", role: "owner", until: null, owner: ana.account, version: 1, guarded: false, follows: true });
const file = (id: string, name: string, alone: string | null = null): FileEntry => ({ id, folder: "", name, type: "text/plain", size: 1, version: 1, at: NOW, by: ana, alone });

const branches: Branch[] = [
  { folder: folder("home", "My drive"), path: [], files: [] },
  { folder: folder("sem", "Semester 4"), path: [], files: [file("m", "Marksheet.csv")] },
  { folder: folder("int", "Internships"), path: [], files: [file("o", "Offer letter.txt", "alone-o")] },
];
const access: AccessList = { members: [{ id: "GPASS", account: rahul.account, kind: "person", label: "rahul", role: "viewer", from: 0, until: null }], rule: { tag: "Closed", values: undefined }, sale: null, above: null } as unknown as AccessList;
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

test("access changes only affect the exact person or team shown for approval", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW * 1000 });
  const members = ["raju", "raju-pune", "rajul", "team", "everyone", "design-team", "james"].map((label) => ({
    ...access.members[0]!, id: label, label, account: `C${label}`, state: "active" as const, until: NOW + 3600,
  }));
  const design = { id: "design", kind: "team" as const, label: "Design", role: "viewer" as const, state: "active" as const, until: NOW + 3600 };
  const all = [...members, design, { ...design, id: "link", kind: "link" as const, label: "Anyone with the link" }];
  for (const [command, expected] of [
    ["revoke raju's access", "raju"],
    ["remove @raju", "raju"],
    ["revoke access for @raju to semester 4", "raju"],
    ["revoke @everyone's access", "everyone"],
    ["revoke @team's access", "team"],
    ["revoke the team's access", "design"],
    ["remove the design team from semester 4", "design"],
    ["revoke @design-team's access", "design-team"],
    ["revoke James’ access", "james"],
    ["extend raju's access by a week", "raju"],
    ["extend the design team's access by a week", "design"],
  ] as const) {
    const { world: there, asked } = await obedient();
    there.drive.sharedThings = async () => [{ ...things[0]!, access: { ...access, members: all } }];
    const [intent] = understand(command);
    assert(intent?.do === "revoke" || intent?.do === "extend", command);
    const plan = await prepare(intent, there);
    assert(plan.kind === "confirm", command);
    const member = all.find(({ id }) => id === expected)!;
    assert.equal(plan.options.length, 1);
    assert.deepEqual(asked.calls, []);
    await plan.run(plan.chosen);
    if (intent.do === "revoke") {
      assert.equal(plan.options[0]!.detail, `Open to ${member.label}`, command);
      assert.deepEqual(asked.calls, [["unshare", "sem", [member]]], command);
    } else {
      assert.deepEqual(asked.calls, [["changeEnd", "sem", member, member.until + 7 * 86400]], command);
    }
  }
});

test("a username ending in -team resolves to an account and repeated names share only once", async () => {
  const { world: there, asked } = await obedient();
  there.drive.findPerson = registered;
  const [intent] = understand("share my marksheet with @design-team and @design-team");
  const plan = await prepare(intent!, there);
  assert(plan.kind === "confirm");
  assert.equal(plan.title, "Share with design-team");
  await plan.run(plan.chosen);
  assert.equal(asked.calls.length, 1);
  assert.equal(asked.calls[0]![0], "share");
});

test("sharing finds the person among those already known", async () => {
  const plan = await prepare({ do: "share", what: "marksheet", people: ["rahul"], role: "viewer", until: NOW + 3600 }, await world());
  assert.equal(plan.kind, "confirm");
  assert.equal(plan.kind === "confirm" && plan.title, "Share with rahul");
});

test("a full name means what has that name, and not the files inside it", async () => {
  const choices = async (what: string) => {
    const plan = await prepare({ do: "link", what, until: null }, await world());
    return plan.kind === "confirm" ? plan.options.map(({ label }) => label) : plan.kind;
  };
  assert.deepEqual(await choices("internships"), ["Internships"]);
  assert.deepEqual(await choices("semester 4 folder"), ["Semester 4"]);
  assert.deepEqual(await choices("offer letter"), ["Offer letter.txt"]);
});

/** What happens when somebody shares the marksheet with `who`, and `friends` already have access to something. */
async function sharedWith(who: string, friends: string[], findPerson: (name: string) => Promise<Person>): Promise<string> {
  const plain = await world();
  const members = friends.map((name) => ({ ...access.members[0]!, account: `C${name}`, label: name }));
  const drive = { ...plain.drive, findPerson, sharedThings: async () => [{ ...things[0]!, access: { ...access, members } }] };
  const plan = await prepare({ do: "share", what: "marksheet", people: [who], role: "viewer", until: null }, { ...plain, drive } as unknown as World);
  if (plan.kind === "ask") return [plan.question, ...plan.choices].join(" | ");
  return plan.kind === "confirm" ? [plan.title, ...plan.notes.slice(1)].join(" | ") : plan.kind;
}
const registered = async (name: string): Promise<Person> => ({ account: "CNEW", name });
const unknown = async (): Promise<Person> => Promise.reject(new DriveError("no-such-person", ""));

test("somebody new is found by the one name they have on Stellar, with a warning", async () => {
  assert.equal(await sharedWith("dr mehta", [], registered), "Share with dr-mehta | You haven’t shared with dr-mehta before. Check that this is the right person.");
});

test("somebody you share with already comes before a stranger with the plain name", async () => {
  assert.equal(await sharedWith("dr mehta", ["dr-mehta-pune"], registered), "Share with dr-mehta-pune");
});

test("asks which one when several people you know match", async () => {
  assert.equal(await sharedWith("dr mehta", ["dr-mehta-pune", "dr-mehta-delhi"], registered), "Which dr mehta? | dr-mehta-pune | dr-mehta-delhi");
});

test("never makes somebody up", async () => {
  assert.equal(await sharedWith("dr mehta", ["rahul"], unknown), "No Meridio account found for @dr-mehta. Check the spelling or enter another username.");
  await assert.rejects(sharedWith("dr mehta", [], async () => Promise.reject(new Error("offline"))), /offline/);
});

test("a missing username prompts for a correction before sharing the same file", async () => {
  const there = await world();
  const home = { ...branches[0]!, files: [file("logo", "meridio-logo.png")] };
  there.branches = [home];
  await there.library.sync(there.branches, "home");
  there.drive.findPerson = async (name) => {
    assert.equal(name, "raju");
    return unknown();
  };
  const [intent] = understand("send raju the meridio logo");
  const missing = await prepare(intent!, there);
  assert(missing.kind === "ask" && missing.typed);
  assert.match(missing.question, /No Meridio account found for @raju/);
  const corrected = await prepare(missing.answer("@rahul"), there);
  assert(corrected.kind === "confirm");
  assert.equal(corrected.title, "Share with rahul");
  assert.deepEqual(corrected.options.map(({ label }) => label), ["meridio-logo.png"]);
});

test("a similar contact is only a suggestion when a username is missing", async () => {
  assert.equal(await sharedWith("raju", ["raju-pune"], unknown), "No Meridio account found for @raju. Check the spelling or enter another username. | raju-pune");
  assert.match(await sharedWith("raju", ["raju-pune"], registered), /^Share with raju \|/);
});

type Asked = { limit?: Limit; calls: [string, ...unknown[]][] };

/** The same drive, but it takes orders and writes them down: which key was asked for, and what was done with it. */
async function obedient(failAt?: number): Promise<{ world: World; asked: Asked }> {
  const plain = await world();
  const asked: Asked = { calls: [] };
  const assistant = new Proxy({}, { get: (_, method: string) => async (...args: unknown[]) => {
    asked.calls.push([method, ...args]);
    if (asked.calls.length === failAt) throw new DriveError("offline");
    if (method === "share") return `share-${asked.calls.length}`;
  } });
  const drive = {
    ...plain.drive,
    page: async (id: string) => ({ ...branches.find(({ folder }) => folder.id === id)!, folders: [] }),
    shareableId: async ({ folder: id, file: name }: { folder: string; file?: string }) => (name ? `alone-${name}` : id),
    openInside: async () => ["alone-o"],
    withAssistant: async (limit: Limit, work: (drive: unknown) => Promise<unknown>) => ((asked.limit = limit), work(assistant)),
  };
  return { world: { ...plain, drive } as unknown as World, asked };
}

async function doIt(intent: Intent): Promise<Asked> {
  const { world: there, asked } = await obedient();
  const plan = await prepare(intent, there);
  assert(plan.kind === "confirm", plan.kind);
  await plan.run(plan.chosen);
  return asked;
}

test("a file's first share gets a key for its own folder and the one that lists it", async () => {
  const { limit, calls } = await doIt({ do: "share", what: "marksheet", people: ["rahul"], role: "viewer", until: null });
  assert.deepEqual(limit!.folders, ["alone-m", "sem"]);
  assert.equal(calls[0]![0], "share");
});

test("each recipient on a sharing receipt gets the hash of their own grant", async () => {
  const { world: there } = await obedient();
  there.drive.findPerson = registered;
  const until = NOW + 3600;
  const plan = await prepare({ do: "share", what: "marksheet", people: ["rahul", "maya"], role: "viewer", until }, there);
  assert(plan.kind === "confirm");
  const { shared } = await plan.run(plan.chosen);
  assert.deepEqual(shared, {
    name: "Marksheet.csv", role: "viewer", until,
    transactions: [{ recipient: "rahul", tx: "share-1" }, { recipient: "maya", tx: "share-2" }],
  });
});

test("a file shared before gets a key for nothing but its own folder", async () => {
  const { limit } = await doIt({ do: "share", what: "offer letter", people: ["rahul"], role: "viewer", until: null });
  assert.deepEqual(limit, { actions: ["share", "share_team"], folders: ["alone-o"], uses: 1 });
});

test("sharing stops on failure and keeps only confirmed grants on the receipt", async () => {
  const { world: there, asked } = await obedient(2);
  there.drive.findPerson = async (name) => ({ account: "C" + name, name });
  const plan = await prepare({ do: "share", what: "marksheet", people: ["rahul", "maya", "sam"], role: "viewer", until: null }, there);
  assert(plan.kind === "confirm");
  const done = await plan.run(plan.chosen);
  assert.equal(asked.calls.length, 2);
  assert.deepEqual(done.shared?.transactions, [{ recipient: "rahul", tx: "share-1" }]);
  assert.equal(done.interrupted, true);
  assert.match(done.text, /maya/);
  assert.match(done.text, /sam/);
});

test("an invalid selection never silently shares the first result", async () => {
  const { world: there, asked } = await obedient();
  const plan = await prepare({ do: "share", what: "marksheet", people: ["rahul"], role: "viewer", until: null }, there);
  assert(plan.kind === "confirm");
  await assert.rejects(plan.run(["other-file"]), { code: "stale" });
  assert.deepEqual(asked.calls, []);
});

test("deleting a folder covers what was shared inside it", async () => {
  const { limit } = await doIt({ do: "delete", what: "internships folder" });
  assert.deepEqual(limit!.folders, ["int", "home", "alone-o"]);
});

test("moving a shared file takes its own folder along", async () => {
  const { limit, calls } = await doIt({ do: "move", what: "offer letter", to: "semester 4" });
  assert.deepEqual(limit!.folders, ["int", "sem", "alone-o"]);
  assert.deepEqual(calls, [["move", "int", "sem", ["o"]]]);
});

test("renaming a file keeps its ending", async () => {
  const { calls } = await doIt({ do: "rename", what: "marksheet", name: "Results" });
  assert.equal(calls[0]![2], "Results.csv");
});

test("removing a name means the person, when nothing is called that", async () => {
  const plan = await prepare({ do: "delete", what: "rahul", person: true }, await world());
  assert(plan.kind === "confirm");
  assert.equal(plan.title, "Remove rahul");
  assert.equal(plan.options.length, 2);
});

test("asks when something should end instead of sharing it forever", async () => {
  const plan = await prepare({ do: "share", what: "marksheet", people: ["rahul"], role: "viewer", until: null, unclear: "the wedding" }, await world());
  assert(plan.kind === "ask");
  const answer = plan.answer("In a week") as { until: number; unclear?: string };
  assert.equal(answer.unclear, undefined);
  assert(Math.abs(answer.until - (NOW + 7 * 86_400)) < 4_000);
  assert.equal((plan.answer("No end date") as { until: null }).until, null);
  assert.equal((await prepare({ do: "link", what: "marksheet", until: NOW - 60 }, await world())).kind, "ask");
});

test("a sale with an unclear deadline, a fixed date or a partial day needs a duration", async () => {
  const there = await world();
  for (const ending of ["until the wedding", "until 2020-01-01", "until Friday", "for an hour", "for 0 days"]) {
    const [intent] = understand(`Sell my marksheet for 2 USDC ${ending}`);
    assert(intent?.do === "sell");
    const plan = await prepare(intent, there);
    assert(plan.kind === "ask", ending);
    assert.deepEqual(plan.answer("7 days"), { ...intent, days: 7 });
    assert.deepEqual(plan.answer("14"), { ...intent, days: 14 });
    assert.deepEqual(plan.answer("No end date"), { ...intent, days: 0 });
    assert.equal((await prepare(plan.answer("0"), there)).kind, "ask");
  }
});

test("asking for something makes one request, to somebody already known", async () => {
  const { world: there } = await obedient();
  const made: unknown[] = [];
  Object.assign(there.drive, { request: async (...asked: unknown[]) => (made.push(asked), folder("req", "ID")) });
  const plan = await prepare({ do: "request", name: "ID", person: "rahul", until: NOW + 3600 }, there);
  assert(plan.kind === "confirm", plan.kind);
  assert.equal(made.length, 0);
  assert.equal((await plan.run(plan.chosen)).open, "req");
  assert.deepEqual(made, [["ID", rahul, NOW + 3600]]);
});

test("a share approval cannot cover a newer version of the selected folder", async () => {
  const { world: there, asked } = await obedient();
  const plan = await prepare({ do: "share", what: "marksheet", people: ["rahul"], role: "viewer", until: null }, there);
  assert(plan.kind === "confirm");
  there.drive.page = async () => ({ ...branches[1]!, folder: { ...branches[1]!.folder, version: 2 }, folders: [] });
  await assert.rejects(plan.run(plan.chosen), { code: "stale" });
  assert.equal(asked.limit, undefined);
  assert.deepEqual(asked.calls, []);
});
