import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Bytes, seal, unseal } from "@meridio/core";

export interface StoredPass {
  envelope: Bytes;
  blob: string;
  endsAt: number;
}

export interface Note {
  at: number;
  note: string;
}

const MAX_NOTES = 50;

export function openDatabase(dataDir: string): DatabaseSync {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, "meridio.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON; PRAGMA foreign_keys = ON;");
  return db;
}

/** Remembers passes until they end. Half B is encrypted on disk and deleted with its pass. */
export class Store {
  private readonly db: DatabaseSync;
  private readonly key: Bytes;

  constructor(db: DatabaseSync, keeperKey: Bytes) {
    this.key = keeperKey;
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS passes (
        id TEXT PRIMARY KEY,
        envelope BLOB NOT NULL,
        half BLOB NOT NULL,
        blob TEXT NOT NULL,
        ends_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS passes_ends_at ON passes (ends_at);
      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room TEXT NOT NULL,
        note TEXT NOT NULL,
        at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS notes_room ON notes (room);
    `);
  }

  async add(id: string, pass: StoredPass, half: Bytes): Promise<void> {
    const sealed = await seal(this.key, half);
    this.db
      .prepare("INSERT INTO passes (id, envelope, half, blob, ends_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, pass.envelope, sealed, pass.blob, pass.endsAt);
  }

  remove(id: string): void {
    this.db.prepare("DELETE FROM passes WHERE id = ?").run(id);
  }

  find(id: string): StoredPass | undefined {
    const row = this.db.prepare("SELECT envelope, blob, ends_at AS endsAt FROM passes WHERE id = ?").get(id);
    return row as unknown as StoredPass | undefined;
  }

  async half(id: string): Promise<Bytes | undefined> {
    const row = this.db.prepare("SELECT half FROM passes WHERE id = ?").get(id) as { half: Bytes } | undefined;
    return row && unseal(this.key, new Uint8Array(row.half));
  }

  /** Written before a payment is sent, so a crash halfway never loses track of someone's money. */
  expectPayment(id: string, at: number): void {
    this.db.prepare("INSERT OR REPLACE INTO orders (id, at) VALUES (?, ?)").run(id, at);
  }

  paymentDone(id: string): void {
    this.db.prepare("DELETE FROM orders WHERE id = ?").run(id);
  }

  /** Payments started before `at` that may still need finishing. */
  openPayments(at: number): string[] {
    return this.db.prepare("SELECT id FROM orders WHERE at < ?").all(at).map((row) => String(row.id));
  }

  /** Leaves a sealed note for a device. Returns false when its room is full. */
  addNote(room: string, note: string, at: number): boolean {
    const { count } = this.db.prepare("SELECT count(*) AS count FROM notes WHERE room = ?").get(room) as { count: number };
    if (count >= MAX_NOTES) return false;
    this.db.prepare("INSERT INTO notes (room, note, at) VALUES (?, ?, ?)").run(room, note, at);
    return true;
  }

  /** Notes are numbered, so a device can ask for those after the last one it saw. */
  notes(room: string, after: number): Note[] {
    const rows = this.db.prepare("SELECT id AS at, note FROM notes WHERE room = ? AND id > ? ORDER BY id").all(room, after);
    return rows.map((row) => ({ at: Number(row.at), note: String(row.note) }));
  }

  removeNotes(before: number): void {
    this.db.prepare("DELETE FROM notes WHERE at < ?").run(before);
  }

  hasBlob(blob: string): boolean {
    return this.db.prepare("SELECT 1 FROM passes WHERE blob = ? LIMIT 1").get(blob) !== undefined;
  }

  removeEnded(now: number): void {
    this.db.prepare("DELETE FROM passes WHERE ends_at <= ? AND id NOT IN (SELECT id FROM orders)").run(now);
  }
}
