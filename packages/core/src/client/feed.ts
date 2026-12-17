// What others shared with me. Stellar doesn't say who a pass is for, so nobody can be asked "what is there for Ana?"
// without learning that Ana asked. Instead every browser reads all the new passes and tries its own key on each.

import { fromBase64, fromBase64Url } from "../bytes.ts";
import { openPass } from "../identity.ts";
import type { ShareRow } from "./api.ts";
import { hold } from "./actors.ts";
import { type Held, readPass } from "./passes.ts";
import type { Context } from "./session.ts";

/** What this browser keeps, encrypted, so that each pass is tried only once. */
interface Saved {
  /** The last row that was read. */
  after: number;
  held: { folder: string; seed: string; about: Held["about"] }[];
  /** Folders that name this account openly: ones it bought or was offered. */
  named: string[];
  /** Everything shared with any team. It matters as soon as this person joins that team. */
  teams: { folder: string; team: string }[];
}

const EMPTY: Saved = { after: 0, held: [], named: [], teams: [] };

export class Feed {
  private readonly ctx: Context;
  private saved: Promise<Saved> | undefined;
  private reading: Promise<boolean> | undefined;
  private writing: Promise<void> | undefined;
  private generation = 0;

  constructor(ctx: Context) {
    this.ctx = ctx;
  }

  private get storeName(): string {
    return `feed:${this.ctx.chain.network.drive}:${this.ctx.session.account}`;
  }

  /** Reads whatever is new. Calls at the same time share one run. Says whether any of it was for this person. */
  update(): Promise<boolean> {
    const generation = this.generation;
    this.reading ??= this.read(generation).finally(() => {
      if (generation === this.generation) this.reading = undefined;
    });
    return this.reading;
  }

  /** Folders this person may have been let into. Stellar still has to say which of them are open. */
  async folders(): Promise<string[]> {
    const { held, named, teams } = await this.load();
    const mine = new Set([...held.map(({ folder }) => folder), ...named]);
    return [...new Set([...mine, ...teams.filter(({ team }) => mine.has(team)).map(({ folder }) => folder)])];
  }

  /** Discard pending results whenever the signed-in session changes. */
  reset(): void {
    this.generation++;
    this.reading = undefined;
    this.saved = undefined;
  }

  async forget(): Promise<void> {
    const key = this.storeName;
    this.reset();
    await this.writing?.catch(() => undefined);
    await this.ctx.store.delete(key);
  }

  private load(): Promise<Saved> {
    const generation = this.generation;
    this.saved ??= this.ctx.store.get(this.storeName).then((bytes) => {
      if (generation !== this.generation) return structuredClone(EMPTY);
      const saved = bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as Saved) : structuredClone(EMPTY);
      for (const { folder, seed, about } of saved.held) hold(this.ctx, folder, { seed, about, pass: openPass(fromBase64Url(seed), this.ctx.session.identity.boxes) });
      return saved;
    });
    return this.saved;
  }

  private async read(generation: number): Promise<boolean> {
    const key = this.storeName;
    const saved = await this.load();
    let found = false;
    while (generation === this.generation) {
      const { rows, next } = await this.ctx.api.shares(saved.after);
      if (generation !== this.generation) return false;
      for (const row of rows) {
        found = (await this.take(saved, row, generation)) || found;
        if (generation !== this.generation) return false;
      }
      if (next === saved.after) return found;
      saved.after = next;
      this.writing = this.ctx.store.set(key, new TextEncoder().encode(JSON.stringify(saved)));
      await this.writing;
    }
    return false;
  }

  private async take(saved: Saved, { folder, who, team, note }: ShareRow, generation: number): Promise<boolean> {
    if (team) {
      if (!saved.teams.some((other) => other.folder === folder && other.team === team)) saved.teams.push({ folder, team });
      return saved.held.some((held) => held.folder === team);
    }
    const { account, identity } = this.ctx.session;
    if (who === account) {
      if (!saved.named.includes(folder)) saved.named.push(folder);
      return true;
    }
    const held = note && who ? await readPass(identity.boxes, fromBase64(note), who) : undefined;
    if (!held || generation !== this.generation) return false;
    saved.held = [...saved.held.filter((other) => other.seed !== held.seed), { folder, seed: held.seed, about: held.about }];
    hold(this.ctx, folder, held);
    return true;
  }
}
