import type { Receipt, Step } from "./types.ts";

type Listener = (receipt: Receipt) => void;

/** Records what each action did, so people can see it and check it on Stellar and IPFS. */
export class Receipts {
  private readonly listeners = new Set<Listener>();

  on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async run<T>(action: string, work: (step: (step: Step) => void) => Promise<T>): Promise<T> {
    let receipt: Receipt = { id: crypto.randomUUID(), action, startedAt: Math.floor(Date.now() / 1000), steps: [], state: "working" };
    const tell = (change: Partial<Receipt>) => {
      receipt = { ...receipt, ...change };
      for (const listener of this.listeners) listener(receipt);
    };
    tell({});
    try {
      const result = await work((step) => tell({ steps: [...receipt.steps, step] }));
      tell({ state: "done" });
      return result;
    } catch (error) {
      tell({ state: "failed" });
      throw error;
    }
  }
}
