import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Action, type ActivityRow, readEntry, toHex } from "@meridio/core";

const TABLES = `
  create table if not exists entries (
    folder text not null, number integer not null, entry text not null, tx text not null,
    primary key (folder, number)
  ) strict;
  create table if not exists members (folder text not null, who text not null, primary key (who, folder)) strict;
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
        const { action, by } = readEntry(entry);
        for (const who of joined(action, by)) this.db.prepare("insert or ignore into members values (?, ?)").run(folder, who);
        for (const who of left(action)) this.db.prepare("delete from members where folder = ? and who = ?").run(folder, who);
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

  foldersOf(names: string[]): string[] {
    const marks = names.map(() => "?").join(",");
    return this.db.prepare(`select distinct folder from members where who in (${marks}) limit 200`).all(...names).map((row) => row.folder as string);
  }
}

/** Only a hint about where to look. Stellar decides who has access, so missing a removal here does no harm. */
function joined(action: Action, by: string): string[] {
  switch (action.tag) {
    case "Shared":
    case "OwnershipOffered":
      return [action.values[0]];
    case "SharedWithTeam":
      return [toHex(action.values[0])];
    case "Bought":
      return [by];
    default:
      return [];
  }
}

const left = (action: Action): string[] => (action.tag === "Removed" ? [...action.values[0], ...action.values[1].map(toHex)] : []);
