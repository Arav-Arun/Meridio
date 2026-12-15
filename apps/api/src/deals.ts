import { type Bytes, dealId, type DealWire, encodeTerms, fromWire, type Network, sha256, toBase64Url, toHex, total } from "@meridio/core";
import type { xdr } from "@stellar/stellar-sdk";
import { type Accounts, readPermission as read } from "./accounts.ts";
import type { DealStore, StoredDeal, StoredDelivery } from "./dealStore.ts";
import { parse, refuse } from "./http.ts";
import type { Signals } from "./signals.ts";
import { arg, type Stellar } from "./stellar.ts";

/** Error codes from contracts/deal/src/lib.rs. */
const ERRORS = {
  1: "already-signed",
  2: "bad-rules",
  3: "not-found",
  4: "too-late",
  5: "withdrawn",
  6: "over",
  7: "nothing-delivered",
  8: "wrong-delivery",
  9: "wrong-half",
  10: "too-early",
  11: "bad-split",
} as const;

const DAY = 24 * 60 * 60;
/** Must match GRACE in the contract. */
const GRACE = 3 * DAY;
/** Both sides can still read a deal this long after it ends. */
const KEEP_AFTER = 90 * DAY;
/** A transaction sent longer ago than this has either reached Stellar or never will. */
const IN_FLIGHT = 2 * 60;

interface OnChain {
  client: string;
  maker: string;
  endsAt: number;
  held: bigint;
  paid: number;
  review?: { content: string; endsAt: number };
}

interface RawDeal {
  client: string;
  ends_at: bigint;
  held: bigint;
  paid: number;
  step: ["Working"] | ["Review", { content: Uint8Array; review_ends: bigint }];
  terms: { maker: string };
}

const readPermission = (auth: string, owner: string) => parse(() => read(auth, owner));
const now = () => Math.floor(Date.now() / 1000);

/**
 * Carries deals between the two sides and Stellar. It also keeps the second half of each file key, which it gives up
 * only inside the transaction that pays for the file.
 */
export class DealKeeper {
  private readonly stellar: Pick<Stellar, "read" | "call">;
  private readonly accounts: Pick<Accounts, "balance">;
  private readonly store: DealStore;
  private readonly signals: Signals;
  private readonly network: Network;

  constructor(services: { stellar: Pick<Stellar, "read" | "call">; accounts: Pick<Accounts, "balance">; dealStore: DealStore; signals: Signals; network: Network }) {
    this.stellar = services.stellar;
    this.accounts = services.accounts;
    this.store = services.dealStore;
    this.signals = services.signals;
    this.network = services.network;
  }

  offer(deal: Omit<StoredDeal, "version">): void {
    readPermission(deal.auth, deal.terms.maker);
    if (!this.store.add(deal, deal.terms.signBy)) throw refuse(409, "exists");
  }

  async view(room: string): Promise<DealWire> {
    const { terms, agreement, version } = this.deal(room);
    const chain = await this.chain(room);
    const split = this.store.split(room);
    const deliveries = this.store.deliveries(room);
    const paidFor = (delivery: StoredDelivery) =>
      chain !== undefined && delivery.stage < chain.paid && deliveries.findLast((d) => d.stage === delivery.stage) === delivery;
    return {
      version,
      terms,
      agreement: toBase64Url(agreement),
      deliveries: await Promise.all(
        deliveries.map(async (delivery) => ({
          stage: delivery.stage,
          envelope: toBase64Url(delivery.envelope),
          ...(delivery.changes && { changes: delivery.changes }),
          ...(paidFor(delivery) && { half: toBase64Url(await this.store.half(delivery.id)) }),
        })),
      ),
      ...(chain && {
        signed: {
          client: chain.client,
          endsAt: chain.endsAt,
          held: String(chain.held),
          paid: chain.paid,
          ...(chain.review && { reviewEnds: chain.review.endsAt }),
        },
      }),
      ...(split && { split: { from: split.from, toMaker: split.toMaker } }),
    };
  }

  async sign(room: string, client: string, auth: string): Promise<string> {
    const deal = this.deal(room);
    const permissions = [readPermission(deal.auth, deal.terms.maker), readPermission(auth, client)];
    const terms = await fromWire(deal.terms, deal.agreement, this.network);
    if ((await this.accounts.balance(client)) < total(terms)) throw refuse(402, "too-little");
    // Set first, so a crash halfway can't lose a deal that Stellar accepted.
    this.store.keep(room, now() + terms.lasts + terms.review + GRACE + KEEP_AFTER);
    return this.change(room, "sign", [arg.encoded(encodeTerms(terms)), arg.address(client)], permissions);
  }

  async withdraw(room: string, auth: string): Promise<string> {
    const deal = this.deal(room);
    const terms = await fromWire(deal.terms, deal.agreement, this.network);
    const tx = await this.change(room, "withdraw", [arg.encoded(encodeTerms(terms))], [readPermission(auth, terms.maker)]);
    this.store.remove(room);
    return tx;
  }

  async deliver(room: string, envelope: Bytes, half: Bytes, blob: string, auth: string): Promise<string> {
    const { maker, paid } = await this.signed(room);
    const permission = readPermission(auth, maker);
    const args = [await this.id(room), arg.bytes(await sha256(envelope)), arg.bytes(await sha256(half))];
    // The key is saved before Stellar hears of the delivery, so a recorded delivery can always be released.
    const delivery = await this.store.addDelivery(room, paid, envelope, half, blob);
    try {
      return await this.change(room, "deliver", args, [permission]);
    } catch (error) {
      if ((await this.signed(room)).review?.content !== toHex(await sha256(envelope))) this.store.removeDelivery(delivery);
      throw error;
    }
  }

  async accept(room: string, auth: string): Promise<string> {
    const { client } = await this.signed(room);
    return this.release(room, [readPermission(auth, client)]);
  }

  async askChanges(room: string, note: string, auth: string): Promise<string> {
    const { client } = await this.signed(room);
    const delivery = await this.underReview(room);
    const args = [await this.id(room), arg.bytes(await sha256(delivery.envelope))];
    const tx = await this.change(room, "ask_changes", args, [readPermission(auth, client)]);
    this.store.answer(delivery.id, note);
    this.changed(room);
    return tx;
  }

  /** Holds the first side's signature until the other side signs for the same amount. */
  async split(room: string, from: string, toMaker: bigint, auth: string): Promise<string | undefined> {
    const { client, maker, held } = await this.signed(room);
    if (from !== client && from !== maker) throw refuse(403, "not-yours");
    if (toMaker < 0n || toMaker > held) throw refuse(400, "bad-split");
    const permission = readPermission(auth, from);
    const waiting = this.store.split(room);
    if (!waiting || waiting.from === from || waiting.toMaker !== String(toMaker)) {
      this.store.proposeSplit(room, { from, toMaker: String(toMaker), auth });
      this.changed(room);
      return undefined;
    }
    const tx = await this.change(room, "split", [await this.id(room), arg.i128(toMaker)], [permission, readPermission(waiting.auth, waiting.from)]);
    this.store.proposeSplit(room, null);
    return tx;
  }

  /** Keeps the promises that need nobody's signature: silence pays the maker, and lateness refunds the client. */
  async sweep(): Promise<void> {
    for (const room of this.store.due(now())) {
      try {
        await this.settle(room);
      } catch (error) {
        console.error(`Deal ${room} will be tried again`, error);
      }
    }
  }

  private async settle(room: string): Promise<void> {
    const chain = await this.chain(room);
    if (!chain || chain.held === 0n) return this.store.checkAt(room, null);
    const { review, endsAt } = chain;
    if (review && review.endsAt <= now() && (await this.canRelease(room, review.content))) {
      await this.release(room, []);
    } else if (Math.max(endsAt, review ? review.endsAt + GRACE : 0) <= now()) {
      await this.change(room, "refund", [await this.id(room)], []);
    } else {
      this.store.checkAt(room, review && review.endsAt > now() ? review.endsAt : Math.max(endsAt, review ? review.endsAt + GRACE : 0));
      return;
    }
    await this.settle(room);
  }

  private async canRelease(room: string, content: string): Promise<boolean> {
    const last = this.store.deliveries(room).at(-1);
    return last !== undefined && toHex(await sha256(last.envelope)) === content;
  }

  private async release(room: string, permissions: xdr.SorobanAuthorizationEntry[]): Promise<string> {
    const delivery = await this.underReview(room);
    return this.change(room, "release", [await this.id(room), arg.bytes(await this.store.half(delivery.id))], permissions);
  }

  private async underReview(room: string): Promise<StoredDelivery> {
    const { review } = await this.signed(room);
    const last = this.store.deliveries(room).at(-1);
    if (!review || !last || !(await this.canRelease(room, review.content))) throw refuse(409, "nothing-delivered");
    return last;
  }

  /** Sends one step to Stellar. The keeper looks again soon after, whatever happens to this request. */
  private async change(room: string, method: string, args: xdr.ScVal[], auth: xdr.SorobanAuthorizationEntry[]): Promise<string> {
    this.store.checkAt(room, now() + IN_FLIGHT);
    const tx = await this.stellar.call(method, args, { contract: this.network.deals, auth, errors: ERRORS });
    this.changed(room);
    return tx;
  }

  private changed(room: string): void {
    this.store.touch(room);
    this.signals.changed(`deal:${room}`);
  }

  private deal(room: string): StoredDeal {
    const deal = this.store.find(room);
    if (!deal) throw refuse(404, "not-found");
    return deal;
  }

  private async id(room: string): Promise<xdr.ScVal> {
    const { terms, agreement } = this.deal(room);
    return arg.bytes(await dealId(await fromWire(terms, agreement, this.network)));
  }

  private async signed(room: string): Promise<OnChain> {
    const chain = await this.chain(room);
    if (!chain) throw refuse(409, "not-signed");
    return chain;
  }

  private async chain(room: string): Promise<OnChain | undefined> {
    const raw = (await this.stellar.read("get", [await this.id(room)], this.network.deals)) as RawDeal | null | undefined;
    if (!raw) return undefined;
    const [step, delivery] = raw.step;
    return {
      client: raw.client,
      maker: raw.terms.maker,
      endsAt: Number(raw.ends_at),
      held: raw.held,
      paid: raw.paid,
      ...(step === "Review" && { review: { content: toHex(new Uint8Array(delivery.content)), endsAt: Number(delivery.review_ends) } }),
    };
  }
}
