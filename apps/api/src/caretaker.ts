import { type Chain, driveInterface, fromHex } from "@meridio/core";
import type { Relayer } from "./relayer.ts";
import type { IndexStore } from "./store.ts";

const EVERY_MS = 24 * 60 * 60 * 1000;
/** The contract keeps what it's asked to renew for 30 days, and does nothing while more than 15 are left. */
const RENEW_BELOW_LEDGERS = (10 * 24 * 60 * 60) / 5;

/**
 * Stellar archives what nobody touches for a month. It can always be brought back, but the next person to open the
 * folder would wait and pay for that. So once a day this renews what is running out. Anyone could do the same.
 */
export class Caretaker {
  private readonly chain: Pick<Chain, "network" | "endingWithin">;
  private readonly relayer: Pick<Relayer, "call">;
  private readonly store: Pick<IndexStore, "folders">;

  constructor(chain: Pick<Chain, "network" | "endingWithin">, relayer: Pick<Relayer, "call">, store: Pick<IndexStore, "folders">) {
    this.chain = chain;
    this.relayer = relayer;
    this.store = store;
  }

  start(): void {
    const run = () => void this.renew().catch((error: unknown) => console.error("Couldn't renew folders", error));
    setInterval(run, EVERY_MS).unref();
    run();
  }

  /** Returns the folders it renewed. One that can't be renewed doesn't hold up the others. */
  async renew(): Promise<string[]> {
    const { drive } = this.chain.network;
    const due = await this.chain.endingWithin(this.store.folders(), RENEW_BELOW_LEDGERS);
    const done = await Promise.allSettled(due.map((id) => this.relayer.call(drive, "renew", driveInterface.args("renew", { id: fromHex(id, 32) }), [])));
    return due.filter((_, i) => done[i]!.status === "fulfilled");
  }
}
