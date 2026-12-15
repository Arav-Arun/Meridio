import type { DatabaseSync } from "node:sqlite";
import { type Bytes, seal, type TermsWire, unseal } from "@meridio/core";

export interface StoredDeal {
  room: string;
  terms: TermsWire;
  agreement: Bytes;
  /** The maker's signature, kept until the client adds theirs. */
  auth: string;
  version: number;
}

export interface StoredDelivery {
  id: number;
  stage: number;
  envelope: Bytes;
  changes?: string;
}

export interface Split {
  from: string;
  toMaker: string;
  auth: string;
}

/** What the chain can't hold: sealed agreements, sealed envelopes and the keys waiting to be released. */
export class DealStore {
  private readonly db: DatabaseSync;
  private readonly key: Bytes;

  constructor(db: DatabaseSync, keeperKey: Bytes) {
    this.db = db;
    this.key = keeperKey;
    db.exec(`
      CREATE TABLE IF NOT EXISTS deals (
        room TEXT PRIMARY KEY,
        terms TEXT NOT NULL,
        agreement BLOB NOT NULL,
        auth TEXT NOT NULL,
        split TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        check_at INTEGER,
        keep_until INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS deals_check_at ON deals (check_at);
      CREATE TABLE IF NOT EXISTS deliveries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room TEXT NOT NULL REFERENCES deals (room) ON DELETE CASCADE,
        stage INTEGER NOT NULL,
        envelope BLOB NOT NULL,
        half BLOB NOT NULL,
        blob TEXT NOT NULL,
        changes TEXT
      ) STRICT;
      CREATE INDEX IF NOT EXISTS deliveries_room ON deliveries (room);
    `);
  }

  /** Returns false if the room is taken. */
  add({ room, terms, agreement, auth }: Omit<StoredDeal, "version">, keepUntil: number): boolean {
    const insert = "INSERT OR IGNORE INTO deals (room, terms, agreement, auth, keep_until) VALUES (?, ?, ?, ?, ?)";
    return this.db.prepare(insert).run(room, JSON.stringify(terms), agreement, auth, keepUntil).changes > 0;
  }

  find(room: string): StoredDeal | undefined {
    const row = this.db.prepare("SELECT room, terms, agreement, auth, version FROM deals WHERE room = ?").get(room);
    if (!row) return undefined;
    return { ...(row as unknown as StoredDeal), terms: JSON.parse(String(row.terms)) as TermsWire, agreement: new Uint8Array(row.agreement as Bytes) };
  }

  remove(room: string): void {
    this.db.prepare("DELETE FROM deals WHERE room = ?").run(room);
  }

  /** Marks a change, so waiting screens know there is something new. */
  touch(room: string): void {
    this.db.prepare("UPDATE deals SET version = version + 1 WHERE room = ?").run(room);
  }

  keep(room: string, until: number): void {
    this.db.prepare("UPDATE deals SET keep_until = max(keep_until, ?) WHERE room = ?").run(until, room);
  }

  /** When the keeper should next look at this deal. `null` means never again. */
  checkAt(room: string, at: number | null): void {
    this.db.prepare("UPDATE deals SET check_at = ? WHERE room = ?").run(at, room);
  }

  due(now: number): string[] {
    return this.db.prepare("SELECT room FROM deals WHERE check_at <= ?").all(now).map((row) => String(row.room));
  }

  async addDelivery(room: string, stage: number, envelope: Bytes, half: Bytes, blob: string): Promise<number> {
    const insert = "INSERT INTO deliveries (room, stage, envelope, half, blob) VALUES (?, ?, ?, ?, ?)";
    return Number(this.db.prepare(insert).run(room, stage, envelope, await seal(this.key, half), blob).lastInsertRowid);
  }

  removeDelivery(id: number): void {
    this.db.prepare("DELETE FROM deliveries WHERE id = ?").run(id);
  }

  deliveries(room: string): StoredDelivery[] {
    const rows = this.db.prepare("SELECT id, stage, envelope, changes FROM deliveries WHERE room = ? ORDER BY id").all(room);
    return rows.map((row) => ({
      id: Number(row.id),
      stage: Number(row.stage),
      envelope: new Uint8Array(row.envelope as Bytes),
      ...(row.changes !== null && { changes: String(row.changes) }),
    }));
  }

  async half(delivery: number): Promise<Bytes> {
    const row = this.db.prepare("SELECT half FROM deliveries WHERE id = ?").get(delivery) as { half: Bytes };
    return unseal(this.key, new Uint8Array(row.half));
  }

  answer(delivery: number, changes: string): void {
    this.db.prepare("UPDATE deliveries SET changes = ? WHERE id = ?").run(changes, delivery);
  }

  split(room: string): Split | undefined {
    const row = this.db.prepare("SELECT split FROM deals WHERE room = ?").get(room);
    return row?.split ? (JSON.parse(String(row.split)) as Split) : undefined;
  }

  proposeSplit(room: string, split: Split | null): void {
    this.db.prepare("UPDATE deals SET split = ? WHERE room = ?").run(split && JSON.stringify(split), room);
  }

  hasBlob(blob: string): boolean {
    return this.db.prepare("SELECT 1 FROM deliveries WHERE blob = ? LIMIT 1").get(blob) !== undefined;
  }

  removeOld(now: number): void {
    this.db.prepare("DELETE FROM deals WHERE keep_until <= ? AND check_at IS NULL").run(now);
  }
}
