import type { PassState } from "@meridio/core";
import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { meridio } from "../lib/meridio.ts";
import { type ReceivedRecord, type SentRecord, shelf, type ShelfRecord } from "../lib/shelf.ts";
import { explain, fileList, money, people, size, when } from "../lib/words.ts";

const ended = (record: SentRecord | ReceivedRecord) => record.endsAt * 1000 <= Date.now();

function sentStatus(record: SentRecord, state: PassState | undefined): string {
  if (record.cancelled) return "Cancelled";
  const opened = state && state.state !== "unknown" ? record.opens - state.opensLeft : 0;
  if (opened > 0 && record.price) return `Sold for ${money(record.price)}`;
  if (opened > 0) return `Opened by ${people(opened)}`;
  if (ended(record)) return `Ended ${when(record.endsAt)}`;
  if (record.price) return `For sale at ${money(record.price)}, until ${when(record.endsAt)}`;
  return `Waiting to be opened, until ${when(record.endsAt)}`;
}

function Sent({ record, onChange }: { record: SentRecord; onChange: () => void }) {
  const [state, setState] = useState<PassState>();
  const [step, setStep] = useState<"idle" | "sure" | "working">("idle");
  const [problem, setProblem] = useState<string>();
  const { id } = record.pass;

  useEffect(() => {
    if (record.cancelled) return;
    const stop = new AbortController();
    meridio.status(id, stop.signal).then(setState, () => undefined);
    return () => stop.abort();
  }, [id, record.cancelled]);

  const cancel = async () => {
    setStep("working");
    try {
      await meridio.cancel(record.pass);
      await shelf.save({ ...record, cancelled: true });
      onChange();
    } catch (error) {
      setProblem(explain(error));
      setStep("idle");
    }
  };

  const canCancel = !record.cancelled && !ended(record) && state?.state === "ready";
  return (
    <li data-open={state?.state === "used" && !record.cancelled}>
      <div>
        <strong>{fileList(record.names)}</strong>
        <span role={problem ? "alert" : undefined}>{problem ?? sentStatus(record, state)}</span>
      </div>
      <span>{size(record.size)}</span>
      {canCancel && step === "idle" && <button type="button" className="button small quiet" onClick={() => setStep("sure")}>Cancel</button>}
      {canCancel && step !== "idle" && (
        <span className="sure">
          <button type="button" className="button small danger" disabled={step === "working"} onClick={cancel}>
            {step === "working" ? "Stopping" : "Stop new opens"}
          </button>
          <button type="button" className="button small quiet" disabled={step === "working"} onClick={() => setStep("idle")}>Keep</button>
        </span>
      )}
    </li>
  );
}

function Received({ record }: { record: ReceivedRecord }) {
  return (
    <li>
      <div>
        <strong>{fileList(record.names)}</strong>
        <span>{ended(record) ? `Ended ${when(record.endsAt)}` : `You can open it until ${when(record.endsAt)}`}</span>
      </div>
      <span>{size(record.size)}</span>
      {!ended(record) && <Link className="button small quiet" href={`/o#${record.secret}`}>Open</Link>}
    </li>
  );
}

export function Activity() {
  const [records, setRecords] = useState<ShelfRecord[]>();
  const load = useCallback(() => void shelf.all().then(setRecords), []);
  useEffect(load, [load]);

  const sent = records?.filter((r) => r.kind === "sent") ?? [];
  const received = records?.filter((r) => r.kind === "received") ?? [];
  return (
    <main className="page">
      <h1>Activity</h1>
      <p className="hint">This list is kept in this browser only. Clearing your browser data removes it.</p>
      {records && sent.length + received.length === 0 && (
        <div className="empty">
          <p>Files you send or open will show up here.</p>
          <Link href="/send" className="button">Send a file</Link>
        </div>
      )}
      {sent.length > 0 && (
        <section>
          <h2>Sent</h2>
          <ul className="records">{sent.map((r) => <Sent key={r.pass.id} record={r} onChange={load} />)}</ul>
        </section>
      )}
      {received.length > 0 && (
        <section>
          <h2>Received</h2>
          <ul className="records">{received.map((r) => <Received key={r.id} record={r} />)}</ul>
        </section>
      )}
    </main>
  );
}
