import { type Incoming, type Opened, toHex } from "@meridio/core";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useHash } from "../lib/useHash.ts";
import { Check, FileLock2, Link2Off, LoaderCircle } from "lucide-react";
import { Proof } from "../components/Stellar.tsx";
import { Pay } from "../components/Pay.tsx";
import { OpenedFiles } from "../components/OpenedFiles.tsx";
import { meridio } from "../lib/meridio.ts";
import { type MyAccount, wasDismissed } from "../lib/passkey.ts";
import { readerKeys, shelf, triedBefore } from "../lib/shelf.ts";
import { useAccount, type UseAccount } from "../lib/useAccount.ts";
import { explain, fileList, size, when } from "../lib/words.ts";

type View =
  | { step: "looking"; slow?: boolean }
  | { step: "ready" | "opening"; incoming: Incoming; price?: bigint }
  | { step: "open"; incoming: Incoming; opened: Opened }
  | { step: "stopped"; message: string; retry?: boolean };

export function Open() {
  const code = useHash();
  const mine = useAccount();
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>({ step: "looking" });

  useEffect(() => {
    const stop = new AbortController();
    setView({ step: "looking" });
    const slow = setTimeout(() => setView((now) => (now.step === "looking" ? { step: "looking", slow: true } : now)), 2500);
    meridio
      .look(code, stop.signal)
      .then(async (incoming) => {
        // If this browser opened or paid for it before, it can do so again for nothing.
        const again = incoming.state === "used" && (await triedBefore(toHex(incoming.pass.claim.public)));
        if (stop.signal.aborted) return;
        if (again) setView({ step: "ready", incoming });
        else if (incoming.state === "ready") setView({ step: "ready", incoming, ...(incoming.price && { price: incoming.price }) });
        else setView({ step: "stopped", message: explainState(incoming.state) });
      })
      .catch((error: unknown) => !stop.signal.aborted && setView({ step: "stopped", message: lookProblem(error), retry: error instanceof TypeError }));
    return () => {
      clearTimeout(slow);
      stop.abort();
    };
  }, [code, attempt]);

  const open = async (incoming: Incoming, price?: bigint, account?: MyAccount) => {
    const asked = { incoming, ...(price && { price }) };
    setView({ step: "opening", ...asked });
    try {
      const id = toHex(incoming.pass.claim.public);
      const opened = await meridio.open(incoming, await readerKeys(id), price ? account?.payer : undefined);
      const files = incoming.envelope?.about.files ?? [];
      await shelf.save({
        kind: "received",
        id,
        secret: code,
        names: files.map((f) => f.name),
        size: files.reduce((n, f) => n + f.size, 0),
        at: Date.now(),
        endsAt: incoming.endsAt,
      });
      setView({ step: "open", incoming, opened });
    } catch (error) {
      if (wasDismissed(error)) return setView({ step: "ready", ...asked });
      setView({ step: "stopped", message: explain(error), ...(error instanceof TypeError && { retry: true }) });
    }
  };


  return (
    <main className="sky">
      <section className="panel" data-open={view.step === "open"} aria-live="polite">
        {view.step === "looking" && (
          <>
            <div className="symbol"><LoaderCircle className="spin" /></div>
            <h1>{view.slow ? "It’s on its way" : "Finding your file"}</h1>
            <p className="hint">{view.slow ? "The sender is still uploading. Keep this page open." : "This takes a moment."}</p>
          </>
        )}
        {(view.step === "ready" || view.step === "opening") && (
          <Ready view={view} mine={mine} onOpen={(account) => open(view.incoming, view.price, account)} />
        )}
        {view.step === "open" && (
          <>
            <div className="symbol success"><Check /></div>
            <h1>Ready to download</h1>
            <OpenedFiles files={view.opened.files} />
            {view.opened.tx && <Proof tx={view.opened.tx} />}
          </>
        )}
        {view.step === "stopped" && (
          <>
            <div className="symbol"><Link2Off /></div>
            <h1>File unavailable</h1>
            <p>{view.message}</p>
            <div className="actions">
              {view.retry && <button type="button" className="button" onClick={() => setAttempt(attempt + 1)}>Try again</button>}
              <Link href="/" className={view.retry ? "button quiet" : "button"}>Back to Meridio</Link>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

interface ReadyProps {
  view: { step: "ready" | "opening"; incoming: Incoming; price?: bigint };
  mine: UseAccount;
  onOpen: (account?: MyAccount) => void;
}

function Ready({ view, mine, onOpen }: ReadyProps) {
  const { envelope, endsAt } = view.incoming;
  const files = envelope?.about.files ?? [];
  const opening = view.step === "opening";
  return (
    <>
      <div className="symbol"><FileLock2 /></div>
      <h1 className="file-heading">{fileList(files.map((f) => f.name)) || "Private transfer"}</h1>
      {files.length > 1 && <details className="contents">
        <summary>View all {files.length} files</summary>
        <ul>{files.map((file,i) => <li key={i}>{file.name} <span>{size(file.size)}</span></li>)}</ul>
      </details>}
      <p className="hint">
        {size(files.reduce((n, f) => n + f.size, 0))}. You can open it until {when(endsAt)}.
      </p>
      {envelope?.about.note && <blockquote>{envelope.about.note}</blockquote>}
      {view.price ? (
        <Pay price={view.price} paying={opening} mine={mine} onPay={onOpen} />
      ) : (
        <div className="actions">
          <button type="button" className="button" disabled={opening} onClick={() => onOpen()}>{opening ? "Decrypting…" : files.length > 1 ? "Open files" : "Open file"}</button>
        </div>
      )}
    </>
  );
}

const explainState = (state: "ready" | "used" | "ended") =>
  state === "ended"
    ? "This file’s time is up. Ask the sender for a new one."
    : "It has already been opened as many times as the sender allowed, or they cancelled it.";

const lookProblem = (error: unknown) =>
  error instanceof Error && /isn't a Meridio pass/.test(error.message)
    ? "This link is incomplete. Copy the whole link, or scan the code again."
    : explain(error);
