import { type BoxKeys, boxKeys, type SentPass } from "@meridio/core";
import { createStore, del, entries, get, set } from "idb-keyval";

/** What this browser remembers. None of it is sent anywhere. */
export interface SentRecord {
  kind: "sent";
  pass: SentPass;
  names: string[];
  size: number;
  at: number;
  endsAt: number;
  opens: number;
  price?: bigint;
  cancelled?: boolean;
}

export interface ReceivedRecord {
  kind: "received";
  id: string;
  secret: string;
  names: string[];
  size: number;
  at: number;
  endsAt: number;
}

/** A deal this browser made, signed or saved. The secret is all it takes to read it again. */
export interface DealRecord {
  kind: "deal";
  secret: string;
  title: string;
  /** The person on the other side. */
  other: string;
  amount: bigint;
  at: number;
}

export type ShelfRecord = SentRecord | ReceivedRecord | DealRecord;

const records = createStore("meridio-records", "records");
const keys = createStore("meridio-keys", "keys");

function recordId(record: ShelfRecord): string {
  if (record.kind === "sent") return `sent:${record.pass.id}`;
  return record.kind === "received" ? `received:${record.id}` : `deal:${record.secret}`;
}

export const shelf = {
  save: (record: ShelfRecord) => set(recordId(record), record, records),
  remove: (record: ShelfRecord) => del(recordId(record), records),
  async all(): Promise<ShelfRecord[]> {
    const found = await entries<string, ShelfRecord>(records);
    return found.map(([, record]) => record).sort((a, b) => b.at - a.at);
  },
};

/** Whether this browser has opened, paid for or tried this pass before. */
export const triedBefore = async (id: string): Promise<boolean> => (await get(id, keys)) !== undefined;

/** One key per pass, kept so this browser can open the same file again without using another open. */
export async function readerKeys(id: string): Promise<BoxKeys> {
  const known = await get<BoxKeys>(id, keys);
  if (known) return known;
  const fresh = boxKeys();
  await set(id, fresh, keys);
  return fresh;
}
