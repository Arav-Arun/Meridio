/** Counts recent use per visitor, in memory only. */
export class Limits {
  private counts = new Map<string, { used: number; resetAt: number }>();

  /** Returns false once `key` has used more than `max` within the window. */
  use(key: string, amount: number, max: number, windowMs: number): boolean {
    const now = Date.now();
    let entry = this.counts.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { used: 0, resetAt: now + windowMs };
      this.counts.set(key, entry);
    }
    if (entry.used + amount > max) return false;
    entry.used += amount;
    return true;
  }

  sweep(): void {
    const now = Date.now();
    for (const [key, entry] of this.counts) if (entry.resetAt <= now) this.counts.delete(key);
  }
}
