// Search that never leaves this device. It reads files the way the person does, through the drive, keeps what it
// learned encrypted, and forgets a file as soon as the person can't open it any more.

import { BlockMissing, type Branch, type DeviceStore, type FileEntry, type Folder, fromBase64, isDriveError, toBase64, utf8 } from "@meridio/core";

/** Turns texts into lists of numbers, where similar meanings give similar lists. */
export type Embed = (texts: string[]) => Promise<Float32Array[]>;
/** The words inside a file, or "" when there are none to read. */
export type ReadText = (file: FileEntry) => Promise<string>;

export interface Entry {
  /** Changes with every version and rename, so nothing old is ever shown. */
  key: string;
  folder: Folder;
  /** Missing for a folder. */
  file?: FileEntry;
  name: string;
  path: string[];
  text: string;
  vectors: Int8Array[];
}

export interface Hit {
  entry: Entry;
  /** From 0 to 2. */
  score: number;
  /** The words around the match, when it was inside the file. */
  quote?: string;
}

const STORE = "library";
const MAX_TEXT = 20_000;
const PIECE = 700;
const MAX_PIECES = 6;
const MAX_SENTENCES = 12;
/** Part of every key. Raising it makes devices read everything again, after a change to how files are read. */
const READING = 2;
/** Measured with the model the web app uses: unrelated texts stay below the first number, and close ones pass the second. */
const UNRELATED = 0.25;
const SAME_SUBJECT = 0.7;
const GOOD_ENOUGH = 0.25;
/** Words that say nothing about which file is meant, so a question is searched for what it's about. */
const COMMON = new Set(
  "a an the my our your his her their of for to in on at by and or is are was were be been am with from about all any it this that these those i we you he she they me us them what which who when where why how much many do does did have has had can could will would should file files document documents folder folders doc docs show find".split(" "),
);
/** Everyday words that stand for one another in questions about files. */
const ALIKE = [
  "owe due payable invoice bill",
  "pay paid payment receipt received",
  "landlord rent rental lease tenant",
  "grade mark marksheet score result exam transcript",
  "resume cv",
  "flight ticket boarding airline",
  "job offer employment internship",
  "doctor medical health prescription hospital",
  "insurance policy",
  "electricity power",
  "id identity passport licence license aadhaar",
  "contract agreement",
  "salary wage payslip stipend income",
  "photo picture image",
].map((group) => group.split(" "));

type Kept = Record<string, { text: string; vectors: string[] }>;

export class Library {
  entries: Entry[] = [];
  private readonly store: DeviceStore;
  private readonly readText: ReadText;
  private readonly embed: Embed;
  private kept: Promise<Kept> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private generation = 0;
  private writing: Promise<void> | undefined;

  constructor(store: DeviceStore, readText: ReadText, embed: Embed) {
    this.store = store;
    this.readText = readText;
    this.embed = embed;
  }

  /** Learns what's new and forgets what's gone. Names can be searched at once, and contents as they are read. */
  sync(branches: Branch[], home: string, onProgress?: (left: number) => void): Promise<void> {
    const generation = this.generation;
    const run = this.queue.then(() => {
      if (generation === this.generation) return this.read(branches.flatMap((branch) => toEntries(branch, home)), generation, onProgress);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  forget(): Promise<void> {
    // Invalidate slow reads immediately. Only a store write already in flight needs to finish before deletion.
    this.generation++;
    this.entries = [];
    this.kept = undefined;
    const clear = (this.writing ?? Promise.resolve()).catch(() => undefined).then(() => this.store.delete(STORE));
    this.writing = clear;
    this.queue = clear;
    return clear;
  }

  private async read(fresh: Entry[], generation: number, onProgress?: (left: number) => void): Promise<void> {
    const kept = await (this.kept ??= this.load());
    if (generation !== this.generation) return;
    for (const entry of fresh) {
      const known = kept[entry.key];
      if (known) Object.assign(entry, { text: known.text, vectors: known.vectors.map((vector) => new Int8Array(fromBase64(vector).buffer)) });
    }
    this.entries = fresh;

    const unread = fresh.filter((entry) => !kept[entry.key]);
    for (const [done, entry] of unread.entries()) {
      onProgress?.(unread.length - done);
      let unreachable = false;
      const read = entry.file && (await this.readText(entry.file).catch((error: unknown) => void (unreachable = error instanceof BlockMissing || isDriveError(error))));
      const text = (read ?? "").slice(0, MAX_TEXT);
      if (generation !== this.generation) return;
      const vectors = (await this.embed(pieces(entry, text)).catch(() => [])).map(shrink);
      if (generation !== this.generation) return;
      Object.assign(entry, { text, vectors });
      // Without its meaning, or its contents because of a bad connection, the entry is tried again next time.
      if (vectors.length > 0 && !unreachable) kept[entry.key] = { text, vectors: vectors.map((vector) => toBase64(new Uint8Array(vector.buffer as ArrayBuffer))) };
    }
    onProgress?.(0);
    const current = new Set(fresh.map(({ key }) => key));
    const gone = Object.keys(kept).filter((key) => !current.has(key));
    for (const key of gone) delete kept[key];
    if (unread.length > 0 || gone.length > 0) {
      this.writing = this.store.set(STORE, utf8(JSON.stringify(kept)));
      await this.writing;
    }
  }

  private async load(): Promise<Kept> {
    const bytes = await this.store.get(STORE);
    return bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as Kept) : {};
  }

  /** Best first. Words find what was named, meaning finds what was worded differently, and files with both come first. */
  async search(query: string, among: Entry[] = this.entries): Promise<Hit[]> {
    const generation = this.generation;
    const words = wordsOf(query).filter((word) => !COMMON.has(word));
    const wanted = words.length > 0 ? words : wordsOf(query);
    const [meaning] = among.some((entry) => entry.vectors.length > 0) ? (await this.embed([query]).catch(() => [])).map(shrink) : [];
    if (generation !== this.generation) return [];
    const rarity = new Map(wanted.map((word) => [word, Math.log(1 + among.length / (1 + among.filter((entry) => wordMatch(word, entry) > 0).length))]));
    const total = [...rarity.values()].reduce((sum, value) => sum + value, 0) || 1;
    return among
      .map((entry): Hit => {
        const byWords = wanted.reduce((sum, word) => sum + wordMatch(word, entry) * rarity.get(word)!, 0) / total;
        const likeness = meaning ? Math.max(0, ...entry.vectors.map((vector) => cosine(meaning, vector))) : 0;
        const byMeaning = Math.min(1, Math.max(0, (likeness - UNRELATED) / (SAME_SUBJECT - UNRELATED)));
        const quote = quoteOf(entry, wanted);
        return { entry, score: byWords + byMeaning, ...(quote && { quote }) };
      })
      .filter((hit) => hit.score >= GOOD_ENOUGH)
      .sort((a, b) => b.score - a.score);
  }
}

function toEntries({ folder, path, files }: Branch, home: string): Entry[] {
  const isHome = folder.id === home;
  const inside = isHome ? [] : [...path, folder.name];
  const self: Entry[] = isHome || folder.kind === "team" || folder.kind === "file" ? [] : [{ key: `${READING}/${folder.id}/${folder.name}`, folder, name: folder.name, path, text: "", vectors: [] }];
  return [...self, ...files.map((file) => ({ key: `${READING}/${folder.id}/${file.id}/${file.version}/${file.name}`, folder, file, name: file.name, path: inside, text: "", vectors: [] }))];
}

/** "Offer_letter.pdf" is called "Offer letter" by people. */
const withoutEnding = (name: string): string => name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_-]+/g, " ");
export const plainName = (name: string): string => withoutEnding(name).trim().toLowerCase();

function pieces({ name, path }: Entry, text: string): string[] {
  const title = [...path, withoutEnding(name)].join(", ");
  const parts = Array.from({ length: Math.min(MAX_PIECES, Math.ceil(text.length / PIECE)) }, (_, i) => `${title}. ${text.slice(i * PIECE, (i + 1) * PIECE)}`);
  // A short sentence gets lost in the text around it, so the first ones are also compared by themselves.
  const sentences = text.slice(0, PIECE * MAX_PIECES).split(/(?<=[.!?])\s+|\n+/).map((sentence) => sentence.trim()).filter(({ length }) => length >= 12 && length <= 200);
  return [title, ...parts, ...sentences.slice(0, MAX_SENTENCES)];
}

/** Lower case, split at anything that isn't a letter or number, and without endings that only change the grammar. */
const wordsOf = (text: string): string[] =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((word) =>
    word.length < 4 ? word : word.replace(/ies$/, "y").replace(/(x|ss|sh|ch)es$/, "$1").replace(/([^su])s$/, "$1").replace(/(.{3,}[^e])(?:ing|ed)$/, "$1"),
  );

function wordMatch(word: string, entry: Entry): number {
  const alike = ALIKE.filter((group) => group.includes(word)).flat();
  return Math.max(...[word, ...alike].map((each) => exactMatch(each, entry)));
}

function exactMatch(word: string, entry: Entry): number {
  const inName = best(word, wordsOf(entry.name));
  if (inName === 1) return 1;
  return Math.max(inName, 0.6 * best(word, wordsOf(entry.path.join(" "))), entry.text && wordsOf(entry.text).includes(word) ? 0.6 : 0);
}

const best = (word: string, words: string[]): number => (words.includes(word) ? 1 : word.length > 2 && words.some((other) => other.startsWith(word)) ? 0.8 : 0);

function quoteOf({ text }: Entry, words: string[]): string | undefined {
  const lower = text.toLowerCase();
  const at = words.map((word) => lower.indexOf(word)).find((index) => index >= 0);
  if (at === undefined) return undefined;
  const start = Math.max(0, lower.lastIndexOf(" ", Math.max(0, at - 40)));
  return `${start > 0 ? "…" : ""}${text.slice(start, start + 120).replace(/\s+/g, " ").trim()}${start + 120 < text.length ? "…" : ""}`;
}

/** One byte a number is plenty for comparing, and a quarter of the space. */
function shrink(vector: Float32Array): Int8Array {
  const most = Math.max(...vector.map(Math.abs)) || 1;
  return Int8Array.from(vector, (value) => Math.round((value / most) * 127));
}

function cosine(a: Int8Array, b: Int8Array): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    aa += x * x;
    bb += y * y;
  }
  return dot / (Math.sqrt(aa * bb) || 1);
}
