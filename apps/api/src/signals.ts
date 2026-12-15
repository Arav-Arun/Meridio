import { EventEmitter, once } from "node:events";

/** Lets a request wait until something changes, so screens update the moment they can. */
export class Signals {
  private readonly events = new EventEmitter().setMaxListeners(0);

  changed(topic: string): void {
    this.events.emit(topic);
  }

  async wait(topic: string, ms: number, cancelled: AbortSignal): Promise<void> {
    const signal = AbortSignal.any([AbortSignal.timeout(ms), cancelled]);
    await once(this.events, topic, { signal }).catch(() => undefined);
  }
}
