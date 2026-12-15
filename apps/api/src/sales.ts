import { type Bytes, fromHex, toHex } from "@meridio/core";
import type { xdr } from "@stellar/stellar-sdk";
import { arg, type Stellar } from "./stellar.ts";
import type { Store } from "./store.ts";

const MINUTE = 60 * 1000;
/** A payment sent longer ago than this has either reached Stellar or never will. */
const IN_FLIGHT = 2 * MINUTE;
/** Revealing Half B just as a refund becomes possible could give the file away for free. */
const SETTLE_MARGIN = 5 * MINUTE;

interface Order {
  reader: Bytes;
  refundAt: number;
}

/** Buying takes two steps on Stellar: the price is locked first, then revealing Half B pays the seller. */
export class Sales {
  private readonly stellar: Pick<Stellar, "read" | "call">;
  private readonly store: Store;

  constructor(stellar: Pick<Stellar, "read" | "call">, store: Store) {
    this.stellar = stellar;
    this.store = store;
  }

  async pay(id: string, args: xdr.ScVal[], auth: xdr.SorobanAuthorizationEntry): Promise<void> {
    this.store.expectPayment(id, Date.now());
    await this.stellar.call("pay", args, { auth: [auth] });
  }

  /** Whether this device has paid and the file can still be unlocked. */
  async state(id: string, reader: Bytes): Promise<"none" | "paid" | "returning"> {
    const order = await this.order(id);
    if (!order || toHex(order.reader) !== toHex(reader)) return "none";
    return canSettle(order) ? "paid" : "returning";
  }

  async settle(id: string, half: Bytes): Promise<string> {
    const tx = await this.stellar.call("settle", [passId(id), arg.bytes(half)]);
    this.store.paymentDone(id);
    return tx;
  }

  /** Finishes or refunds payments that something interrupted, so a buyer never has to chase their money. */
  async sweep(): Promise<void> {
    for (const id of this.store.openPayments(Date.now() - IN_FLIGHT)) {
      try {
        await this.resolve(id);
      } catch (error) {
        console.error(`Payment for ${id} isn't finished yet`, error);
      }
    }
  }

  private async resolve(id: string): Promise<void> {
    const order = await this.order(id);
    if (!order) return this.store.paymentDone(id);
    const half = await this.store.half(id);
    if (half && canSettle(order)) {
      await this.settle(id, half);
    } else if (order.refundAt <= Date.now()) {
      await this.stellar.call("refund", [passId(id)]);
      this.store.paymentDone(id);
    }
  }

  private async order(id: string): Promise<Order | undefined> {
    const found = (await this.stellar.read("order", [passId(id)])) as { reader: Uint8Array; refund_at: bigint } | null | undefined;
    return found ? { reader: new Uint8Array(found.reader), refundAt: Number(found.refund_at) * 1000 } : undefined;
  }
}

const canSettle = (order: Order): boolean => order.refundAt > Date.now() + SETTLE_MARGIN;
const passId = (id: string): xdr.ScVal => arg.bytes(fromHex(id, 32));
