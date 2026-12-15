import { fromBase64Url, passLink } from "@meridio/core";
import { Check, FileText, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import type { Rules, Sending } from "../lib/useSender.ts";
import { explain, fileList, money, people, size, when } from "../lib/words.ts";
import { Code } from "./Code.tsx";
import { CopyLink } from "./CopyLink.tsx";
import { RulesForm } from "./RulesForm.tsx";
import { Proof } from "./Stellar.tsx";

interface Props {
  sending: Sending;
  onRules: (rules: Rules) => void;
  onRetry: () => void;
  onDone: () => void;
}

export function SendPanel({ sending, onRules, onRetry, onDone }: Props) {
  const [editing, setEditing] = useState(false);
  const { files, rules, stage, progress, opened, endsAt, sent, tx } = sending;
  const link = passLink(location.origin, fromBase64Url(sent.secret));
  const finished = opened >= rules.opens;
  const failed = stage === "failed";
  const title = failed ? "Transfer failed" : finished && rules.sale ? "Sold for " + money(rules.sale.price)
    : opened ? "Opened by " + people(opened) : "Share your files";

  return (
    <section className="panel">
      {finished && <div className="symbol success"><Check /></div>}
      <h1 aria-live="polite">{title}</h1>
      {!failed && !finished && <>
        <p className="hint">Scan this QR code or share the private link.</p>
        <Code text={link} label="QR code to open this transfer" />
      </>}
      <div className="what">
        <FileText size={19}/>
        <strong>{fileList(files.map(f => f.name))}</strong>
        <span>{size(files.reduce((n, f) => n + f.size, 0))}</span>
      </div>
      {failed && <p role="alert">{explain(sending.error)}</p>}
      {stage === "storing" && <div className="progress">
        <progress value={progress} max={1} aria-label="Uploading" />
        <span>Encrypting and uploading · {Math.round(progress * 100)}%</span>
      </div>}
      {stage === "confirming" && <p className="hint" role="status">Saving access rules on Stellar…</p>}
      {stage === "ready" && (finished ?
        <p className="hint">No more people can open this link.</p> :
        <button className="edit-access" type="button" onClick={() => setEditing(true)} aria-haspopup="dialog">
          <span>{rules.sale ? money(rules.sale.price) : people(rules.opens)} · Expires {when(endsAt)}</span>
          <SlidersHorizontal size={16}/> Edit
        </button>
      )}
      <div className="actions">
        {failed ? <button type="button" className="button" onClick={onRetry}>Try again</button> :
          !finished && <CopyLink link={link} />}
        {(failed || stage === "ready") && <button type="button" className={finished ? "button" : "button quiet"} onClick={onDone}>Send another</button>}
      </div>
      {tx && <Proof tx={tx} />}
      {editing && !finished && <RulesForm published rules={rules} onSave={next => { setEditing(false); onRules(next); }} onClose={() => setEditing(false)} />}
    </section>
  );
}
