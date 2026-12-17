// Turns an intent into something a person can check and agree to. Nothing here changes the drive: a plan that would
// change something carries a `run`, and the screen calls it only after the person agreed. `run` then works with a key
// that Stellar limits to exactly the folders and actions on the plan.

import { type Branch, canChangeEnd, type Drive, DriveError, type FileEntry, type Folder, formatAmount, isDriveError, type Limit, type Member, type OwnerSigner, parseAmount, type Person, type Place, type SharedThing } from "@meridio/core";
import { labelFor } from "./group.ts";
import { EVERYTHING, type Intent, THIS } from "./intent.ts";
import { type Entry, type Hit, type Library, plainName } from "./library.ts";
import { takeEnding } from "./when.ts";

export interface World {
  drive: Drive;
  library: Library;
  branches: Branch[];
  /** The folder on screen. */
  here: string;
  /** Asks the passkey or wallet, for what only the owner can approve. */
  owner(): Promise<OwnerSigner>;
}

/** One line of a plan. The person can leave it out, or pick another. */
interface Option {
  id: string;
  label: string;
  detail: string;
}

export interface Confirm {
  kind: "confirm";
  title: string;
  options: Option[];
  /** "one" when the plan needs a single target, and the others are guesses in case the first is wrong. */
  pick: "one" | "many";
  chosen: string[];
  notes: string[];
  button: string;
  danger: boolean;
  /** What the assistant's key may do, or nothing when the person's own passkey or wallet signs. */
  limits: string | null;
  run(chosen: string[]): Promise<Done>;
}

export interface Done {
  text: string;
  /** A batch stopped after some grants were confirmed. Don't start the next command. */
  interrupted?: boolean;
  shared?: {
    name: string;
    role: "viewer" | "editor" | "manager";
    until: number | null;
    transactions: { recipient: string; tx: string }[];
  };
  /** A sharing link's secret part. */
  link?: string;
  /** A folder that's now for sale. */
  sale?: string;
  /** A folder to go to. */
  open?: string;
}

export type Plan =
  | { kind: "found"; hits: Hit[] }
  | { kind: "access"; things: SharedThing[] }
  | { kind: "check"; file: FileEntry }
  /** Something is missing or unclear. `answer` makes the request again with what the person chose. */
  | { kind: "ask"; question: string; choices: string[]; /** What a typed answer would be, when one makes sense. */ typed?: string; answer(choice: string): Intent }
  /** Things to say, as a way in. */
  | { kind: "examples"; text: string; examples: string[] }
  | { kind: "nothing"; text: string }
  | Confirm;

interface Target {
  id: string;
  name: string;
  path: string[];
  place: Place;
  folder: Folder;
  file?: FileEntry;
}

const MAX_GUESSES = 4;
const NAME = "Their Meridio name";
const EXAMPLES = [
  "Share my lease with rahul until Friday 5pm",
  "Make a link to my portfolio for 2 days",
  "Ask rahul for his ID by Friday",
  "Who can open my files?",
  "Has anyone changed my rental agreement?",
  "Sell my course notes for 2 USDC for a month",
  "Sort this folder by type",
  "Move my passport scan to Travel",
  "Stop sharing my tax returns",
];
const nothing = (text: string): Plan => ({ kind: "nothing", text });

export async function prepare(intent: Intent, world: World): Promise<Plan> {
  switch (intent.do) {
    case "find":
      return { kind: "found", hits: (await world.library.search(intent.what)).slice(0, 8) };
    case "access":
      return access(intent.what, world);
    case "check": {
      const target = (await targets(intent.what, world, isFile))[0];
      return target?.file ? { kind: "check", file: target.file } : nothing("I couldn’t tell which file you mean. Try part of its name.");
    }
    case "create":
      return create(intent.name, world);
    case "request":
      return askWhen(intent) ?? request(intent, world);
    case "rename":
      return rename(intent, world);
    case "move":
      return move(intent, world);
    case "share":
      return askWhen(intent) ?? share(intent, world);
    case "link":
      return askWhen(intent) ?? link(intent, world);
    case "extend":
      return askWhen(intent) ?? extend(intent, world);
    case "revoke":
      return revoke(intent, world);
    case "organize":
      return organize(intent, world);
    case "sell":
      return sell(intent, world);
    case "unsell":
      return unsell(intent.what, world);
    case "delete":
      return remove(intent, world);
    case "give":
      return give(intent, world);
    case "count":
      return count(world);
    case "help":
      return help(intent.about);
  }
}

/** Nothing is shared without an end because its end couldn't be read, or shared until a time that has passed. */
function askWhen(intent: Extract<Intent, { until: number | null }>): Plan | undefined {
  const { until, unclear, ...rest } = intent;
  const passed = until !== null && until * 1000 <= Date.now();
  if (!unclear && !passed) return undefined;
  return {
    kind: "ask",
    question: passed ? "That time has passed. When should it end?" : `I don’t know when “${unclear}” is. When should it end?`,
    choices: ["In an hour", "Tomorrow", "In a week", ...(intent.do === "extend" ? [] : ["No end date"])],
    typed: "Friday 5pm, or 20 December",
    answer: (said) => {
      const words = said.toLowerCase();
      if (words === "no end date") return { ...rest, until: null } as Intent;
      const ending = takeEnding(words.startsWith("in ") ? `for ${words.slice(3)}` : `until ${words.replace(/^(?:until|till) /, "")}`, new Date());
      return { ...rest, until: ending.until, ...(ending.unclear && { unclear: ending.unclear }) } as Intent;
    },
  };
}

// Answers

async function access(what: string, world: World): Promise<Plan> {
  const things = await sharedMatching(what, world);
  return things.length > 0 ? { kind: "access", things } : nothing(what === EVERYTHING ? "Only you. Nothing in your drive is shared." : "Nobody else can open that.");
}

function count({ branches }: World): Plan {
  const mine = branches.filter(({ folder }) => folder.role === "owner" && folder.kind !== "team");
  const files = mine.reduce((sum, branch) => sum + branch.files.length, 0);
  const others = branches.filter(({ folder }) => folder.role !== "owner").reduce((sum, branch) => sum + branch.files.length, 0);
  // My drive itself doesn't count as one of the folders in it.
  const folders = mine.length - 1;
  return nothing(`You have ${plural(files, "file")}${folders > 0 ? ` and ${plural(folders, "folder")}` : ""}.${others > 0 ? ` Others share ${plural(others, "file")} with you.` : ""}`);
}

function help(about: Extract<Intent, { do: "help" }>["about"]): Plan {
  switch (about) {
    case "upload":
      return nothing("Drop files anywhere on this page, or press Upload in the folder they belong in. They’re encrypted before they leave this device.");
    case "undo":
      return nothing("I can’t undo a step, but little is lost. Older versions are under Versions on each file, moved files can be moved back, and people you removed can be let in again. Deleted files are gone.");
    case "everything":
      return { kind: "examples", text: "Say it in your own words. I show what will happen before anything does. For example:", examples: EXAMPLES };
  }
}

// Plans

async function share(intent: Extract<Intent, { do: "share" }>, world: World): Promise<Plan> {
  const { drive } = world;
  const found = await targets(intent.what, world, isOwned);
  if (found.length === 0) return nothing(`I couldn’t find ${describe(intent.what)} among the things you own.`);
  if (intent.people.length === 0) return { kind: "ask", question: "Who should I share it with?", choices: [], typed: NAME, answer: (name) => ({ ...intent, people: [name] }) };

  const known = await contacts(world);
  const to: (Person | Folder)[] = [];
  for (const name of intent.people) {
    const match = await recipient(name, known, world);
    if ("choices" in match) return { kind: "ask", typed: NAME, ...match, answer: (choice) => ({ ...intent, people: intent.people.map((other) => (other === name ? choice : other)) }) };
    const who = match.who;
    const duplicate = to.some((other) => isTeam(who) ? isTeam(other) && other.id === who.id : !isTeam(other) && other.account === who.account);
    if (!duplicate) to.push(who);
  }
  const strangers = to.filter((who) => !isTeam(who) && !known.some((person) => person.account === who.account));
  const everyone = list(to.map(nameOf));
  return {
    kind: "confirm",
    title: `Share with ${everyone}`,
    ...guesses(found),
    notes: [
      `${to.length === 1 && !isTeam(to[0]!) ? "They" : "Everyone"} can ${{ viewer: "open it", editor: "open it and add files", manager: "open it, add files and share it" }[intent.role]}, ${endingOf(intent.until)}.`,
      ...strangers.map((who) => `You haven’t shared with ${nameOf(who)} before. Check that this is the right person.`),
    ],
    button: "Share",
    danger: false,
    limits: `share this one thing${to.length > 1 ? ` with these ${to.length}` : ""}${noteIn(found)}`,
    async run([chosen]) {
      const target = await pick(world, found, chosen);
      const terms = { role: intent.role, until: intent.until };
      const transactions: { recipient: string; tx: string }[] = [];
      const shared = { name: target.name, ...terms, transactions };
      return drive.withAssistant(await standInLimit(world, target, ["share", "share_team"], to.length), async (assistant) => {
        for (const who of to) {
          try {
            const tx = await (isTeam(who) ? assistant.shareWithTeam(target.place, who.id, terms) : assistant.share(target.place, who, terms));
            transactions.push({ recipient: nameOf(who), tx });
          } catch (error) {
            if (!transactions.length) throw error;
            // The last submission may have settled even if the response was lost.
            const skipped = to.slice(transactions.length + 1).map(nameOf);
            const text = `Couldn’t confirm access for ${nameOf(who)}. ${skipped.length ? `Skipped ${list(skipped)}. ` : ""}Check Access before trying again.`;
            return { interrupted: true, text, shared };
          }
        }
        return { text: `${everyone} can open ${target.name} now.`, shared };
      });
    },
  };
}

async function link({ what, until }: Extract<Intent, { do: "link" }>, world: World): Promise<Plan> {
  const found = await targets(what, world, isOwned);
  if (found.length === 0) return nothing(`I couldn’t find ${describe(what)} among the things you own.`);
  return {
    kind: "confirm",
    title: "Make a link",
    ...guesses(found),
    notes: [`Anyone who gets the link can open it, ${endingOf(until)}.`],
    button: "Make link",
    danger: false,
    limits: `share this one thing${noteIn(found)}`,
    async run([chosen]) {
      const target = await pick(world, found, chosen);
      const { link, tx } = await world.drive.withAssistant(await standInLimit(world, target, ["share"], 1), (assistant) => assistant.createLink(target.place, { role: "viewer", until }));
      return { text: `Here is the link to ${target.name}.`, link, shared: { name: target.name, role: "viewer", until, transactions: [{ recipient: "Anyone with the link", tx }] } };
    },
  };
}

/**
 * A file that was never shared by itself gets a folder of its own on the way, which is listed next to the file. So the
 * key needs both of those folders, and only those.
 */
async function standInLimit({ drive }: World, { place, file }: Target, actions: Limit["actions"], uses: number): Promise<Limit> {
  const id = await drive.shareableId(place);
  return file && !file.alone ? { actions: [...actions, "create", "create_shared", "commit"], folders: [id, place.folder], uses: uses + 2 } : { actions, folders: [id], uses };
}

/** What else that key may do, said next to the plan. */
const noteIn = (found: Target[]): string => (found.some(({ file }) => file && !file.alone) ? ", and note that in its folder" : "");

async function extend(intent: Extract<Intent, { do: "extend" }>, world: World): Promise<Plan> {
  const { what, people, until, more } = intent;
  if (until === null) return askWhen({ ...intent, unclear: "later" })!;
  const now = Math.floor(Date.now() / 1000);
  // Links and buyers can't be given more time: a link is made again, and a buyer buys again.
  const things = (await sharedMatching(what, world))
    .map((thing) => ({ ...thing, who: membersCalled(thing.access.members, people, true).filter(canChangeEnd) }))
    .filter(({ who }) => who.length > 0);
  if (things.length === 0) return nothing(people.length > 0 ? `${list(people)} doesn’t have access there that ends.` : "Nobody’s access to that has an end date.");
  const endFor = ({ until: end }: Member) => (more ? Math.max(end!, now) + (until - now) : until);
  return {
    kind: "confirm",
    title: "Change when access ends",
    options: things.map(({ id, name, who }) => ({ id, label: name, detail: list(who.map((member) => `${member.label}, ${endingOf(endFor(member))}`)) })),
    pick: "many",
    chosen: things.map(({ id }) => id),
    notes: [],
    button: "Change it",
    danger: false,
    limits: "share what you leave ticked",
    async run(chosen) {
      const picked = things.filter(({ id }) => chosen.includes(id));
      const uses = picked.reduce((sum, { who }) => sum + who.length, 0);
      await world.drive.withAssistant({ actions: ["share", "share_team"], folders: picked.map(({ id }) => id), uses }, async (assistant) => {
        for (const { id, who } of picked)
          for (const member of who) await assistant.changeEnd(id, member, Math.floor(endFor(member)));
      });
      return { text: `Done. ${list(picked.map(({ name }) => name))} ${picked.length === 1 ? "has" : "have"} a new end date.` };
    },
  };
}

async function revoke({ what, people }: Extract<Intent, { do: "revoke" }>, world: World): Promise<Plan> {
  const things = (await sharedMatching(what, world)).filter(({ access: { members } }) => membersCalled(members, people).length > 0);
  if (things.length === 0) return nothing(people.length > 0 ? `${list(people)} can’t open that, so there’s nothing to remove.` : "Nobody else can open that, so there’s nothing to remove.");
  const who = people.length > 0 ? list(people) : "everyone";
  const hasBuyers = things.some(({ access: { members } }) => members.some(({ kind, state }) => kind === "buyer" && state === "active"));
  return {
    kind: "confirm",
    title: `Remove ${who}`,
    options: things.map(({ id, name, access }) => ({ id, label: name, detail: `Open to ${list(membersCalled(access.members, people).map((member) => member.label))}` })),
    pick: "many",
    chosen: things.map(({ id }) => id),
    notes: [
      "The keys change at once, so nothing can be opened or loaded again. Copies people already saved stay with them.",
      ...(hasBuyers ? ["People who paid keep what they bought."] : []),
      ...(things.some(({ access: { above } }) => above?.members.length) ? ["People who get in through the folder above still can. Remove them there."] : []),
    ],
    button: "Remove access",
    danger: true,
    limits: `close what you leave ticked${hasBuyers ? ", except to people who paid" : ""}`,
    async run(chosen) {
      const picked = things.filter(({ id }) => chosen.includes(id));
      await world.drive.withAssistant({ actions: ["lock", "revoke", "commit", ...(hasBuyers ? (["share"] as const) : [])], folders: picked.map(({ id }) => id), uses: 3 * picked.length }, async (assistant) => {
        for (const { id, access } of picked) await (people.length > 0 ? assistant.unshare(id, membersCalled(access.members, people)) : assistant.unshareEveryone(id));
      });
      return { text: `Done. ${list(picked.map(({ name }) => name))} ${picked.length === 1 ? "is" : "are"} closed to ${who}${hasBuyers && people.length === 0 ? " except people who paid" : ""}.` };
    },
  };
}

async function organize({ what, by }: Extract<Intent, { do: "organize" }>, world: World): Promise<Plan> {
  const source = await sourceFolder(what, world);
  if (source.role !== "owner") return nothing("I can only sort folders you own.");
  const groups = new Map<string, Entry[]>();
  for (const entry of world.library.entries.filter((candidate) => candidate.file && candidate.folder.id === source.id && isOwnFile(toTarget(candidate)))) {
    const label = labelFor(entry, by);
    if (label) groups.set(label, [...(groups.get(label) ?? []), entry]);
  }
  if (groups.size === 0) return nothing(`None of the files in ${source.name} say which ${by} they belong to.`);
  const sorted = [...groups].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  return {
    kind: "confirm",
    title: `Sort ${source.name} by ${by}`,
    options: sorted.map(([label, entries]) => ({ id: label, label, detail: list(entries.map(({ name }) => name)) })),
    pick: "many",
    chosen: sorted.map(([label]) => label),
    notes: [`Files that don’t mention a ${by} stay where they are. Nothing is deleted.`],
    button: "Sort files",
    danger: false,
    limits: "move files between these folders",
    async run(chosen) {
      const wanted = sorted.filter(([label]) => chosen.includes(label)).map(([name, entries]) => ({ name, files: entries.map(({ file }) => file!.id) }));
      const plan = await world.drive.planGroups(source.id, wanted);
      const moving = new Set(wanted.flatMap(({ files }) => files));
      const alone = [...groups.values()].flat().flatMap(({ file }) => (moving.has(file!.id) && file!.alone) || []);
      const limit: Limit = { actions: ["create", "commit", "relocate", "lock"], folders: [source.id, ...plan.map(({ into }) => into.id), ...alone], uses: plan.length + 1 + alone.length };
      await world.drive.withAssistant(limit, (assistant) => assistant.organize(source.id, plan));
      return { text: `${source.name} is sorted into ${list(wanted.map(({ name }) => name))}.`, open: source.id };
    },
  };
}

async function sell({ what, price, token, days }: Extract<Intent, { do: "sell" }>, world: World): Promise<Plan> {
  if (days === null) {
    return {
      kind: "ask",
      question: "Paid access starts at purchase and lasts a whole number of days. How long should each buyer have access?",
      choices: ["1 day", "7 days", "30 days", "No end date"],
      typed: "Number of days, e.g. 14",
      answer: (choice) => {
        const count = Number(choice.replace(/ days?$/, ""));
        const duration = Number.isInteger(count) && count > 0 && count <= 0xffff_ffff ? count : null;
        return { do: "sell", what, price, token, days: choice.toLowerCase() === "no end date" ? 0 : duration };
      },
    };
  }
  const { drive } = world;
  const found = await targets(what, world, isOwned);
  const amount = parseAmount(price);
  if (found.length === 0) return nothing(`I couldn’t find ${describe(what)} among the things you own.`);
  if (!amount) return nothing("That price doesn’t work. Try a number such as 2 or 0.5.");
  return {
    kind: "confirm",
    title: `Sell for ${formatAmount(amount)} ${token}`,
    ...guesses(found),
    notes: [`Its name becomes public. Buyers can open it ${days === 0 ? "forever" : `for ${plural(days, "day")}`}, and the money goes straight to you.`, "So that buyers get in without waiting for you, any two of the three key services can open it from then on."],
    button: "Put up for sale",
    danger: false,
    limits: `put this one thing up for sale, and let the shop in so AI agents can buy it${noteIn(found)}`,
    async run([chosen]) {
      const target = await pick(world, found, chosen);
      const id = await drive.shareableId(target.place);
      const listing = { title: target.name, about: "" };
      const sale = { price: amount, token: token === "XLM" ? drive.network.xlm : drive.network.usdc, days, payees: [{ to: drive.me!.account, percent: 100 }], listing };
      await drive.withAssistant(await standInLimit(world, target, ["sell", "share", "commit"], 3), (assistant) => assistant.sell(target.place, sale));
      return { text: `${target.name} is for sale.`, sale: id };
    },
  };
}

async function unsell(what: string, world: World): Promise<Plan> {
  const things = (await sharedMatching(what, world)).filter(({ access }) => access.sale);
  if (things.length === 0) return nothing(what === EVERYTHING ? "Nothing of yours is for sale." : "That isn’t for sale.");
  return {
    kind: "confirm",
    title: "Stop selling",
    options: things.map(({ id, name, access: { sale } }) => ({ id, label: name, detail: `For sale for ${formatAmount(sale!.price)} ${sale!.token === world.drive.network.xlm ? "XLM" : "USDC"}` })),
    pick: "many",
    chosen: things.map(({ id }) => id),
    notes: ["People who paid keep what they bought."],
    button: "Stop selling",
    danger: false,
    limits: "take what you leave ticked off sale",
    async run(chosen) {
      const picked = things.filter(({ id }) => chosen.includes(id));
      await world.drive.withAssistant({ actions: ["stop_selling", "revoke", "commit"], folders: picked.map(({ id }) => id), uses: 3 * picked.length }, async (assistant) => {
        for (const { id } of picked) await assistant.stopSelling(id);
      });
      return { text: `${list(picked.map(({ name }) => name))} ${picked.length === 1 ? "is" : "are"} no longer for sale.` };
    },
  };
}

async function rename({ what, name }: Extract<Intent, { do: "rename" }>, world: World): Promise<Plan> {
  const options = await targets(what, world, isOwned);
  if (options.length === 0) return nothing(`I couldn’t find ${describe(what)} among the things you own.`);
  // A file that loses its ending can't be opened by the right app any more.
  const nameFor = ({ file }: Target) => (file && !/\.[a-z0-9]{1,5}$/i.test(name) ? `${name}${/\.[a-z0-9]{1,5}$/i.exec(file.name)?.[0] ?? ""}` : name);
  return {
    kind: "confirm",
    title: `Rename to ${nameFor(options[0]!)}`,
    ...guesses(options),
    notes: [],
    button: "Rename",
    danger: false,
    limits: "save changes where this is listed",
    async run([chosen]) {
      const target = await pick(world, options, chosen);
      const { file, folder } = target;
      const folders = [folder.id, ...(file?.alone ? [file.alone] : []), ...(!file && folder.parent ? [folder.parent] : [])];
      await world.drive.withAssistant({ actions: ["commit"], folders, uses: folders.length }, (assistant) => (file ? assistant.renameFile(file, nameFor(target)) : assistant.renameFolder(folder.id, name)));
      return { text: `${target.name} is now ${nameFor(target)}.` };
    },
  };
}

async function move({ what, to }: Extract<Intent, { do: "move" }>, world: World): Promise<Plan> {
  const { drive, library, branches } = world;
  const toHome = to === EVERYTHING || to === "home";
  const places = library.entries.filter(({ file, folder }) => !file && folder.kind === "folder" && folder.role === "owner");
  const into = toHome ? branches.find(({ folder }) => folder.id === drive.home)?.folder : to === THIS ? branches.find(({ folder }) => folder.id === world.here)?.folder : (await library.search(to.replace(/ folder$/, ""), places))[0]?.entry.folder;
  if (!into) return nothing(`I couldn’t find a folder called ${describe(to)}. Say “Create a folder called ${to.replace(/ folder$/, "")}” to make one.`);
  const inside = new Set(within(branches, into.id).map(({ folder }) => folder.id));
  const found = await targets(what, world, (target) =>
    target.file ? isOwnFile(target) && target.folder.id !== into.id : isOwned(target) && target.folder.parent !== null && target.folder.parent !== into.id && target.folder.id !== into.id && !within(branches, target.folder.id).some(({ folder }) => folder.id === into.id),
  );
  if (found.length === 0) return nothing(inside.size > 0 && what !== THIS ? `I couldn’t find ${describe(what)} among the things that can move to ${into.name}.` : "That can’t be moved there.");
  return {
    kind: "confirm",
    title: `Move to ${into.name}`,
    ...guesses(found),
    notes: [into.id === drive.home ? "Only you, and people it was shared with by itself, will be able to open it." : `People who can open ${into.name} will be able to open it. People of the folder it leaves won’t, unless it was shared with them by itself.`],
    button: "Move",
    danger: false,
    limits: "change the folders it moves between",
    async run([chosen]) {
      const { file, folder, name } = await pick(world, found, chosen);
      const folders = file ? [folder.id, into.id, ...(file.alone ? [file.alone] : [])] : [folder.id, folder.parent!, into.id];
      await drive.withAssistant({ actions: ["commit", "relocate", "lock"], folders, uses: folders.length }, (assistant) => (file ? assistant.move(folder.id, into.id, [file.id]) : assistant.moveFolder(folder, into.id)));
      return { text: `${name} is in ${into.name} now.`, open: into.id };
    },
  };
}

async function remove({ what, person }: Extract<Intent, { do: "delete" }>, world: World): Promise<Plan> {
  const found = await targets(what, world, (target) => (target.file ? isOwnFile(target) : isOwned(target) && target.folder.parent !== null));
  // "Remove rahul" is about a person, unless something is called that too.
  const isPerson = person && (await world.drive.sharedThings(world.branches)).some(({ access }) => membersCalled(access.members, [what]).length > 0);
  if (isPerson) {
    const named = found.filter(({ name }) => name.toLowerCase().includes(what));
    if (named.length === 0) return revoke({ do: "revoke", what: EVERYTHING, people: [what] }, world);
    const access = `${what}’s access`;
    return { kind: "ask", question: "Which one should I remove?", choices: [access, named[0]!.name], answer: (choice) => (choice === access ? { do: "revoke", what: EVERYTHING, people: [what] } : { do: "delete", what }) };
  }
  if (found.length === 0) return nothing(`I couldn’t find ${describe(what)} among the things you own.`);
  return {
    kind: "confirm",
    title: "Delete",
    ...guesses(found),
    notes: ["It disappears for everyone, with everything in it, and anyone you shared it with loses access."],
    button: "Delete",
    danger: true,
    limits: "close it and take it off its folder’s list",
    async run([chosen]) {
      const { file, folder, name } = await pick(world, found, chosen);
      const inside = file ? [folder.id, ...(file.alone ? [file.alone] : [])] : [folder.id, folder.parent!, ...(await world.drive.openInside(folder.id))];
      await world.drive.withAssistant({ actions: ["lock", "commit"], folders: inside, uses: inside.length }, (assistant) => (file ? assistant.deleteFiles(folder.id, [file.id]) : assistant.deleteFolder(folder)));
      return { text: `${name} is gone.`, open: file ? folder.id : folder.parent! };
    },
  };
}

async function give(intent: Extract<Intent, { do: "give" }>, world: World): Promise<Plan> {
  const found = await targets(intent.what, world, (target) => !target.file && isOwned(target));
  if (found.length === 0) return nothing("I couldn’t find that among the folders you own. Only whole folders can change owner.");
  const known = await contacts(world);
  const match = await recipient(intent.person, known, world);
  if ("choices" in match) return { kind: "ask", typed: NAME, ...match, answer: (person) => ({ ...intent, person }) };
  const { who } = match;
  if (isTeam(who)) return nothing("A team can’t own a folder. Choose one person.");
  return {
    kind: "confirm",
    title: `Give to ${nameOf(who)}`,
    ...guesses(found),
    notes: ["They become the owner once they accept, and you lose access then. Only they could give it back.", "The assistant can’t do this by itself. Your passkey or wallet will ask you."],
    button: "Offer it",
    danger: true,
    limits: null,
    async run([chosen]) {
      const target = await pick(world, found, chosen);
      await world.drive.offerOwnership(await world.owner(), target.folder.id, who);
      return { text: `${nameOf(who)} can accept ${target.name} under Shared with me.` };
    },
  };
}

async function request(intent: Extract<Intent, { do: "request" }>, world: World): Promise<Plan> {
  const { name, person, until } = intent;
  const match = await recipient(person, await contacts(world), world);
  if ("choices" in match) return { kind: "ask", typed: NAME, ...match, answer: (choice) => ({ ...intent, person: choice }) };
  const { who } = match;
  if (isTeam(who)) return nothing("Ask one person at a time, so nobody sees what the others send.");
  return {
    kind: "confirm",
    title: `Ask ${nameOf(who)}`,
    options: [{ id: who.account, label: name, detail: "A new folder in My drive" }],
    pick: "one",
    chosen: [who.account],
    notes: [`${nameOf(who)} can add files to it ${endingOf(until)}. Only the two of you can open it.`],
    button: "Ask",
    danger: false,
    limits: null,
    async run() {
      const made = await world.drive.request(name, who, until);
      return { text: `${nameOf(who)} sees your request under Shared with me.`, open: made.id };
    },
  };
}

function create(name: string, { drive, branches, here }: World): Plan {
  const parent = (branches.find(({ folder }) => folder.id === here && folder.role !== "viewer") ?? branches[0]!).folder;
  return {
    kind: "confirm",
    title: "New folder",
    options: [{ id: parent.id, label: name, detail: `In ${parent.name}` }],
    pick: "one",
    chosen: [parent.id],
    notes: [],
    button: "Create",
    danger: false,
    limits: null,
    async run() {
      const made = await drive.createFolder(parent.id, name);
      return { text: `${name} is ready.`, open: made.id };
    },
  };
}

// Finding the right thing

const isFile = (target: Target) => target.file !== undefined;
/** In somebody else's folder, Stellar couldn't hold the assistant to its plan. So it only changes what this person owns. */
const isOwned = ({ folder }: Target) => folder.role === "owner";
const isOwnFile = (target: Target) => isFile(target) && isOwned(target);

/** A folder and the ones in it. */
function within(branches: Branch[], id: string): Branch[] {
  const below = branches.filter(({ folder }) => folder.parent === id && folder.id !== id && folder.kind !== "team");
  return [...branches.filter(({ folder }) => folder.id === id), ...below.flatMap(({ folder }) => within(branches, folder.id))];
}

function toTarget({ folder, file, name, path }: Pick<Entry, "folder" | "file" | "name" | "path">): Target {
  const place = { folder: folder.id, ...(file && { file: file.id }) };
  return { id: file ? `${folder.id}/${file.id}` : folder.id, name, path, place, folder, ...(file && { file }) };
}

/** What the words could mean, best first. Asking for a folder or a file by that word rules the other out. */
async function targets(what: string, { library, branches, here, drive }: World, allowed: (target: Target) => boolean): Promise<Target[]> {
  if (what === THIS) {
    const branch = branches.find(({ folder }) => folder.id === here);
    const [only] = branch?.files ?? [];
    const options = branch ? [...(here === drive.home ? [] : [toTarget({ ...branch, name: branch.folder.name })]), ...(only && branch.files.length === 1 ? [toTarget({ ...branch, file: only, name: only.name })] : [])] : [];
    return options.filter(allowed);
  }
  return (await bestMatches(what, library, library.entries.filter((entry) => allowed(toTarget(entry))))).slice(0, MAX_GUESSES).map(toTarget);
}

/** What the words most likely mean. "My taxes folder" only means folders, a full name only means what has that name, and anything far behind the best is left out. */
async function bestMatches(what: string, library: Pick<Library, "search">, entries: Entry[]): Promise<Entry[]> {
  const wantsFolder = /\bfolder$/.test(what);
  const wantsFile = /\b(?:file|document|doc|pdf|letter|photo|picture|image|paper|sheet)$/.test(what);
  const hits = await library.search(what, entries.filter((entry) => (wantsFolder ? !entry.file : !wantsFile || entry.file)));
  const name = plainName(what.replace(/ folder$/, ""));
  const named = hits.filter(({ entry }) => plainName(entry.name) === name);
  const best = hits[0]?.score ?? 0;
  return (named.length > 0 ? named : hits.filter(({ score }) => score > best / 2)).map(({ entry }) => entry);
}

/** The folder whose files should be sorted: one that matches the words, or else the one on screen. */
async function sourceFolder(what: string, { library, branches, here }: World): Promise<Folder> {
  const named = what === THIS || what === EVERYTHING ? [] : await library.search(what, library.entries.filter(({ file, folder }) => !file && folder.role === "owner"));
  return named[0]?.entry.folder ?? (branches.find(({ folder }) => folder.id === here) ?? branches[0]!).folder;
}

/** Shared things that match the words, or sit inside a folder that does. */
async function sharedMatching(what: string, { drive, library, branches, here }: World): Promise<SharedThing[]> {
  const things = await drive.sharedThings(branches);
  if (what === EVERYTHING) return things;
  const isShared = new Set(things.map(({ id }) => id));
  const idOf = ({ file, folder }: Entry) => (file ? file.alone : folder.id);
  const entries = library.entries.filter(({ folder }) => folder.role === "owner");
  const hits = what === THIS ? entries.filter((entry) => entry.folder.id === here) : await bestMatches(what, library, entries);
  const folders = hits.filter((entry) => !entry.file).map(({ folder, path }) => [...path, folder.name].join("/"));
  const inside = entries.filter(({ path }) => folders.some((folder) => `${path.join("/")}/`.startsWith(`${folder}/`)));
  const wanted = new Set([...hits, ...inside].flatMap((entry) => idOf(entry) ?? []).filter((id) => isShared.has(id)));
  return things.filter(({ id }) => wanted.has(id));
}

// Finding the right person

const isTeam = (who: Person | Folder): who is Folder => "kind" in who;
const nameOf = (who: Person | Folder): string => who.name ?? "somebody without a name";

/** People this person already shares with, in either direction, and everyone in their teams. */
async function contacts({ drive, branches }: World): Promise<Person[]> {
  const teams = branches.filter(({ folder }) => folder.kind === "team" && folder.role === "owner");
  const [things, received, inTeams] = await Promise.all([drive.sharedThings(branches), drive.received(), Promise.all(teams.map(({ folder }) => drive.accessList(folder.id)))]);
  const members = [...things.map(({ access }) => access), ...inTeams].flatMap((access) => access.members.flatMap(({ account, label }) => (account ? [{ account, name: label }] : [])));
  return [...new Map([...members, ...received.map(({ from }) => from)].map((person) => [person.account, person])).values()];
}

type Recipient = { who: Person | Folder } | { question: string; choices: string[] };

// “Design team” refers to a group. “@design-team” refers to a username.
const isTeamName = (words: string) => /(?:^| )team$/.test(words);
const teamName = (words: string) => words.toLowerCase().replace(/^the /, "").replace(/(?:^| )team$/, "");

async function recipient(said: string, known: Person[], { drive, branches }: World): Promise<Recipient> {
  const teams = branches.filter(({ folder }) => folder.kind === "team" && folder.role === "owner").map(({ folder }) => folder);
  if (isTeamName(said)) {
    const words = teamName(said);
    const matching = teams.filter(({ name }) => !words || teamName(name) === words);
    if (matching.length === 1) return { who: matching[0]! };
    if (teams.length === 0) return { question: "You don’t have a team yet. Who should get it?", choices: [] };
    return { question: "Which team?", choices: teams.map(({ name }) => `${name.replace(/ team$/i, "")} team`) };
  }
  const name = said.replace(/^@|^the /, "").replace(/\s+/g, "-");
  // A username like "raju" must never silently resolve to "raju-pune" or a team.
  const exact = known.find((person) => person.name === name);
  if (exact) return { who: exact };
  const similar = known.filter((person) => person.name?.startsWith(`${name}-`));
  if (said.includes(" ")) {
    // Spoken names such as "Dr Mehta" can refer to an existing contact.
    if (similar.length === 1) return { who: similar[0]! };
    if (similar.length > 1) return { question: `Which ${said}?`, choices: similar.map(nameOf) };
    const team = teams.find((folder) => folder.name.toLowerCase() === said.replace(/^the /, ""));
    if (team) return { who: team };
  }
  const person = await drive.findPerson(name).catch((error: unknown) => {
    // No answer from Stellar is not the same as nobody having that name.
    if (isDriveError(error) && error.code === "no-such-person") return undefined;
    throw error;
  });
  if (person) return { who: person };
  return { question: `No Meridio account found for @${name}. Check the spelling or enter another username.`, choices: similar.slice(0, MAX_GUESSES).map(nameOf) };
}

function membersCalled(members: Member[], people: string[], ended = false): Member[] {
  // What somebody paid for stays theirs.
  const current = members.filter(({ state, kind }) => (ended || state !== "ended") && kind !== "buyer");
  if (people.length === 0) return current;
  return current.filter(({ kind, label }) => people.some((name) => {
    if (isTeamName(name)) {
      const team = teamName(name);
      return kind === "team" && (!team || teamName(label) === team);
    }
    const username = name.replace(/^@|^the /, "").replace(/\s+/g, "-").toLowerCase();
    return kind === "person" && label.toLowerCase() === username;
  }));
}

// Words

function guesses(found: Target[]): Pick<Confirm, "options" | "pick" | "chosen"> {
  const options = found.map(({ id, name, path, file }) => ({ id, label: name, detail: `${file ? "File" : "Folder"} in ${path.join(", ") || "My drive"}` }));
  return { options, pick: "one", chosen: [options[0]!.id] };
}

async function pick({ drive }: World, found: Target[], chosen: string | undefined): Promise<Target> {
  const selected = found.find(({ id }) => id === chosen);
  if (!selected) throw new DriveError("stale");
  // A folder can change while its confirmation is on screen. Check before granting a key.
  const { folder } = await drive.page(selected.folder.id);
  if (folder.role !== "owner" || folder.owner !== selected.folder.owner ||
      folder.version !== selected.folder.version || folder.parent !== selected.folder.parent) {
    throw new DriveError("stale");
  }
  return selected;
}
const describe = (what: string): string => (what === THIS ? "what’s on screen" : `“${what}”`);
const endingOf = (until: number | null): string => (until === null ? "with no end date" : `until ${new Date(until * 1000).toLocaleString(undefined, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}`);

function list(names: string[]): string {
  const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return new Intl.ListFormat("en").format(shown);
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;
