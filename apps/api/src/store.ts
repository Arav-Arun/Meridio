import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type ActivityRow } from "@meridio/core";

const TABLES = `
  create table if not exists entries (
    folder text not null, number integer not null, entry text not null, tx text not null,
    primary key (folder, number)
  ) strict;
  create table if not exists place (only integer primary key check (only = 1), cursor text not null) strict;
`;

/**
 * What we remember from the contract's public events. Stellar's public servers keep those for about a week, so rebuilding
 * older ones needs a full archive. Who has access never depends on this.
 */
export class IndexStore {
  private readonly db: DatabaseSync;

  /** One file for each published contract, so a new one starts empty. */
  constructor(dataDir: string, contract: string) {
    mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, `index-${contract}.db`));
    this.db.exec("pragma journal_mode = wal;" + TABLES);
  }

  cursor(): string | undefined {
    return this.db.prepare("select cursor from place").get()?.cursor as string | undefined;
  }

  save(events: ActivityRow[], cursor: string): void {
    this.db.exec("begin");
    try {
      for (const { folder, number, entry, tx } of events) {
        this.db.prepare("insert or ignore into entries values (?, ?, ?, ?)").run(folder, number, entry, tx);
      }
      this.db.prepare("insert or replace into place values (1, ?)").run(cursor);
      this.db.exec("commit");
    } catch (error) {
      this.db.exec("rollback");
      throw error;
    }
  }

  activity(folder: string): ActivityRow[] {
    return this.db.prepare("select * from entries where folder = ? order by number").all(folder) as unknown as ActivityRow[];
  }

  /** What was recorded after a place in the list, oldest first. `at` is the place of each. */
  after(at: number, limit: number): (ActivityRow & { at: number })[] {
    return this.db.prepare("select rowid as at, * from entries where rowid > ? order by rowid limit ?").all(at, limit) as unknown as (ActivityRow & { at: number })[];
  }

  folders(): string[] {
    return this.db.prepare("select distinct folder from entries").all().map((row) => row.folder as string);
  }
}
