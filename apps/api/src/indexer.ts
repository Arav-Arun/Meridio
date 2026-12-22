import { EventEmitter } from "node:events";
import { nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { type ActivityRow, type Network, toHex } from "@meridio/core";
import type { IndexStore } from "./store.ts";

const EVERY_MS = 2_000;
const PAGE = 200;
/** How far back a new server looks: about six days. Stellar's public servers forget events after a week. */
const LOOK_BACK = (6 * 24 * 60 * 60) / 5;

/** Follows the drive contract's events and tells open screens when a folder changes. */
export class Indexer {
  private readonly rpc: rpc.Server;
  private readonly contract: string;
  private readonly store: IndexStore;
  private readonly changes = new EventEmitter<{ changed: [string[]] }>().setMaxListeners(0);
  private running: Promise<void> | undefined;

  constructor({ rpcUrl, drive }: Network, store: IndexStore) {
    this.rpc = new rpc.Server(rpcUrl);
    this.contract = drive;
    this.store = store;
  }

  start(): void {
    setInterval(() => void this.catchUp().catch((error: unknown) => console.error("Couldn't read events", error)), EVERY_MS);
  }

  onChange(listener: (folders: string[]) => void): () => void {
    this.changes.on("changed", listener);
    return () => this.changes.off("changed", listener);
  }

  /** Reads whatever is new. Calls at the same time share one run. */
  catchUp(): Promise<void> {
    this.running ??= this.read().finally(() => (this.running = undefined));
    return this.running;
  }

  private async read(): Promise<void> {
    for (;;) {
      const { events, cursor } = await this.page();
      const rows = events.map(toRow);
      this.store.save(rows, cursor);
      if (rows.length > 0) this.changes.emit("changed", [...new Set(rows.map((row) => row.folder))]);
      if (events.length < PAGE) return;
    }
  }

  private async page(): Promise<rpc.Api.GetEventsResponse> {
    const topics = [[nativeToScVal("entry", { type: "symbol" }).toXDR("base64"), "*"]];
    const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds: [this.contract], topics }];
    const cursor = this.store.cursor();
    if (cursor) {
      try {
        return await this.rpc.getEvents({ filters, cursor, limit: PAGE });
      } catch (error) {
        // After a week without this server, Stellar has forgotten where it was. It then reads whatever is left.
        if (ledgerOf(cursor) >= (await this.rpc.getHealth()).oldestLedger) throw error;
      }
    }
    const { oldestLedger, latestLedger } = await this.rpc.getHealth();
    return this.rpc.getEvents({ filters, startLedger: Math.max(oldestLedger + 1, latestLedger - LOOK_BACK), limit: PAGE });
  }
}

/** A cursor starts with the event's place among everything on Stellar, and the ledger is the upper half of that number. */
const ledgerOf = (cursor: string): number => Number(BigInt(cursor.split("-")[0]!) >> 32n);

function toRow({ topic, value, txHash }: rpc.Api.EventResponse): ActivityRow {
  const folder = toHex(scValToNative(topic[1]!) as Uint8Array);
  if (value.type !== "scvMap" || !value.map) throw new Error("Unexpected event");
  const field = (name: string): xdr.ScVal => {
    const found = value.map!.find(({ key }) => scValToNative(key) === name);
    if (!found) throw new Error(`Event without ${name}`);
    return found.val;
  };
  return { folder, number: scValToNative(field("number")) as number, entry: field("entry").toXDR("base64"), tx: txHash };
}
