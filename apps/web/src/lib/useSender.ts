import { type Price, type Progress, type SentPass, type ShareOptions, type Stored } from "@meridio/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { meridio } from "./meridio.ts";
import { shelf } from "./shelf.ts";

export interface Rules {
  opens: number;
  /** How long it can be opened for, in seconds. */
  lasts: number;
  note: string;
  /** Leave out to share for free. A paid file always opens for one person. */
  sale?: Price;
}

export const DEFAULT_RULES: Rules = { opens: 1, lasts: 24 * 60 * 60, note: "" };

export interface Sending {
  files: File[];
  rules: Rules;
  sent: SentPass;
  endsAt: number;
  stage: "storing" | "confirming" | "ready" | "failed";
  progress: number;
  /** How many people have opened it. */
  opened: number;
  tx?: string;
  error?: unknown;
}

// Locking is much quicker than uploading, so it takes a small part of the bar.
const overall = ({ step, done }: Progress) => (step === "lock" ? done * 0.15 : 0.15 + done * 0.85);

/** Sends files. The pass exists from the first moment, so its code shows while the upload runs. */
export function useSender() {
  const [sending, setSending] = useState<Sending>();
  const current = useRef<{ stored?: Promise<Stored>; stop?: AbortController }>({});

  const update = useCallback((sent: SentPass, change: Partial<Sending>) => {
    setSending((now) => (now?.sent === sent ? { ...now, ...change } : now));
  }, []);

  const publish = useCallback(
    async (files: File[], rules: Rules, stored: Promise<Stored>) => {
      current.current.stop?.abort();
      const stop = (current.current.stop = new AbortController());
      const { sent } = meridio.newPass();
      const endsAt = Math.floor(Date.now() / 1000) + rules.lasts;
      setSending((now) => ({
        files,
        rules,
        sent,
        endsAt,
        stage: now?.stage === "storing" && now.files === files ? "storing" : "confirming",
        progress: now?.files === files ? now.progress : 0,
        opened: 0,
      }));
      try {
        const ready = await stored;
        if (stop.signal.aborted) return;
        update(sent, { stage: "confirming" });
        const options: ShareOptions = { endsAt, opens: rules.opens, ...(rules.note.trim() && { note: rules.note.trim() }), ...(rules.sale && { sale: rules.sale }) };
        // Saved first, so a share can still be cancelled if this page closes at the wrong moment.
        await shelf.save({
          kind: "sent",
          pass: sent,
          names: files.map((f) => f.name),
          size: files.reduce((n, f) => n + f.size, 0),
          at: Date.now(),
          endsAt,
          opens: rules.opens,
          ...(rules.sale && { price: rules.sale.price }),
        });
        const { tx } = await meridio.publish(sent, ready, options);
        if (stop.signal.aborted) {
          await meridio.cancel(sent);
          return;
        }
        update(sent, { stage: "ready", tx });
        for (let left: number | null = rules.opens; left; ) {
          left = await meridio.opensLeft(sent.id, left, stop.signal);
          if (left !== null) update(sent, { opened: rules.opens - left });
        }
      } catch (error) {
        if (!stop.signal.aborted) update(sent, { stage: "failed", error });
      }
    },
    [update],
  );

  const start = useCallback(
    (files: File[], rules: Rules = DEFAULT_RULES) => {
      setSending({ files, rules, sent: { id: "", secret: "", creatorSeed: "" }, endsAt: 0, stage: "storing", progress: 0, opened: 0 });
      const stored = meridio.store(files, (progress) =>
        setSending((now) => (now?.files === files ? { ...now, progress: overall(progress) } : now)),
      );
      current.current.stored = stored;
      void publish(files, rules, stored);
    },
    [publish],
  );

  /** Rules are fixed once they're on Stellar, so a change makes a new pass and cancels the old one. */
  const changeRules = useCallback(
    (rules: Rules) => {
      const { stored } = current.current;
      if (!sending || !stored) return;
      const { sent: old, stage } = sending;
      void publish(sending.files, rules, stored);
      if (stage === "ready") void meridio.cancel(old).catch(() => undefined);
    },
    [publish, sending],
  );

  const reset = useCallback(() => {
    current.current.stop?.abort();
    current.current = {};
    setSending(undefined);
  }, []);

  useEffect(() => () => current.current.stop?.abort(), []);

  return { sending, start, changeRules, reset };
}
