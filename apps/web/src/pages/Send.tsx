import { MAX_BYTES } from "@meridio/core";
import { Clock3, Plus, SlidersHorizontal, UserRound } from "lucide-react";
import { useCallback, useState } from "react";
import { Link } from "wouter";
import { Folder } from "../components/Folder.tsx";
import { RulesForm, duration } from "../components/RulesForm.tsx";
import { SendPanel } from "../components/SendPanel.tsx";
import { Network } from "../components/Stellar.tsx";
import { useFiles } from "../components/useFiles.tsx";
import { DEFAULT_RULES, useSender } from "../lib/useSender.ts";
import { money, size } from "../lib/words.ts";

export function Send() {
  const { sending, start, changeRules, reset } = useSender();
  const [rules, setRules] = useState(DEFAULT_RULES);
  const [editing, setEditing] = useState(false);
  const send = useCallback((chosen: File[]) => start(chosen, rules), [start, rules]);
  const files = useFiles(send, !sending && !editing);

  if (sending?.sent.secret) {
    return <main className="sky">
      <SendPanel key={sending.sent.id} sending={sending} onRules={changeRules}
        onRetry={() => start(sending.files, sending.rules)}
        onDone={() => { setRules(DEFAULT_RULES); reset(); }} />
    </main>;
  }

  return (
    <main className="sky home" data-over={files.over}>
      {files.picker}
      <section className="hero">
        <h1>Share files, <em>privately.</em></h1>
        <p>Send encrypted files with a link or QR code, or <Link href="/receive">receive files on this screen</Link>.</p>
        <div className="transfer">
          <button type="button" className="drop" onClick={files.choose}>
            <Folder />
            <strong>{files.over ? "Release to send" : <><span className="desktop">Drop files here</span><span className="touch">Send files</span></>}</strong>
            <span className="limit">Up to {size(MAX_BYTES)} per transfer</span>
            <span className="button"><Plus size={19} />Choose files</span>
          </button>
          {files.problem && <p role="alert">{files.problem}</p>}
          <button className="settings" type="button" onClick={() => setEditing(true)} aria-haspopup="dialog">
            <span><UserRound />{rules.sale ? money(rules.sale.price) : rules.opens === 1 ? "1 person" : rules.opens + " people"}</span>
            <span><Clock3 />{duration(rules.lasts)}</span>
            <span><SlidersHorizontal />Settings</span>
          </button>
        </div>
      </section>
      {editing && <RulesForm rules={rules} onSave={next => { setRules(next); setEditing(false); }} onClose={() => setEditing(false)} />}
      <Network />
    </main>
  );
}
