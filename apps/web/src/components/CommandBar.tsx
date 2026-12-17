import { type Confirm, type Done, type Entry, type Hit, type Intent, type Plan, prepare, understand } from "@meridio/assistant";
import { type Branch, type FileEntry, formatAmount } from "@meridio/core";
import { Check, LoaderCircle, Mic, Search, Send, ShieldCheck, Square } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { drive, ownerSigner, useAction, useApp } from "../lib/app.tsx";
import { useLibrary, library } from "../lib/assistant/library.ts";
import { record, type Recording } from "../lib/assistant/microphone.ts";
import { transcribe } from "../lib/assistant/models.ts";
import { cx, formatUntil, tokenName } from "../lib/format.ts";
import { ROLE } from "../lib/words.ts";
import { AccessReceipt } from "./AccessReceipt.tsx";
import { FilePreview } from "./FilePreview.tsx";
import { FileIcon, KindIcon } from "./rows.tsx";
import { shopLink } from "./SellDialog.tsx";
import { SendLink } from "./SendLink.tsx";
import { Button, ErrorNote } from "./ui.tsx";
import { VersionsDialog } from "./VersionsDialog.tsx";

/** Things worth asking about this person's own files. The ones that end in a space wait for a name. */
function suggestions(branches: Branch[], here: string): string[] {
  const mine = branches.filter(({ folder }) => folder.role === "owner" && folder.kind !== "team");
  const [newest] = mine.flatMap(({ files }) => files).sort((a, b) => b.at - a.at);
  const [folder] = mine.filter(({ folder: { id } }) => id !== drive.home);
  const open = mine.find(({ folder: { id } }) => id === here);
  return [
    ...(newest ? [`Share ${titleOf(newest.name)} until Friday with `] : []),
    ...(folder ? [`Who can open ${folder.folder.name}?`] : []),
    ...(open && open.files.length > 2 ? ["Sort this folder by type"] : []),
    "Who has access to my files?",
    "Create a folder called ",
    "Ask ",
    "What can you do?",
  ];
}

const titleOf = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, "");

/** The search box in the header. It finds files, and does anything the buttons can do. */
export function CommandBar() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "k") {
        event.preventDefault();
        setOpen(true);
      }
    };
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex min-h-11 w-full max-w-xl items-center gap-2.5 border border-ink bg-paper px-3.5 text-left text-sm text-muted hover:border-action">
        <Search size={17} aria-hidden /><span className="min-w-0 flex-1 truncate"><span className="sm:hidden">Search or ask Meridio</span><span className="max-sm:hidden">Search, or tell Meridio what to do</span></span><Mic size={17} aria-hidden />
      </button>
      {open && <CommandDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/** What is on screen below the box: nothing yet, a plan to check, or what was done. */
type Stage = { plan: Plan; next: Intent[] } | { done: Done };

function CommandDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const [path, go] = useLocation();
  const { branches, unread, error: unreadable } = useLibrary();
  const [text, setText] = useState("");
  const [stage, setStage] = useState<Stage>();
  const [earlier, setEarlier] = useState<Done[]>([]);
  const [hits, setHits] = useState<Hit[]>([]);
  const [file, setFile] = useState<ReactNode>(null);
  const { busy, error, run } = useAction();
  useEffect(() => dialog.current?.showModal(), []);

  // Results show while typing, so plain searching needs no Enter.
  useEffect(() => {
    if (!text.trim() || stage) return setHits([]);
    let current = true;
    const timer = setTimeout(() => void library.search(text).then((found) => current && setHits(found.slice(0, 6))), 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [text, stage, branches]);

  const here = /^\/drive\/(\w+)/.exec(path)?.[1] ?? drive.home;
  const plan = async ([intent, ...next]: Intent[]) => {
    if (!intent) return;
    const all = branches ?? (await drive.everything());
    setStage({ plan: await prepare(intent, { drive, library, branches: all, here, owner: ownerSigner }), next });
  };
  const ask = (words: string) => {
    setText(words);
    setStage(undefined);
    setEarlier([]);
    const intents = understand(words);
    void run(() => plan(intents.length > 0 ? intents : [{ do: "find", what: words }]));
  };
  const agree = (confirm: Confirm, chosen: string[], next: Intent[]) =>
    void run(async () => {
      const done = await confirm.run(chosen);
      setStage({ done });
      if (done.interrupted) return;
      if (done.open) go(done.open === drive.home ? "/drive" : `/drive/${done.open}`);
      // A second request may be about what the first one just made.
      if (next.length > 0) {
        const fresh = await drive.everything();
        await library.sync(fresh, drive.home);
        const following = await prepare(next[0]!, { drive, library, branches: fresh, here: done.open ?? here, owner: ownerSigner });
        // Keep receipts and links available while the next step is reviewed.
        if (done.shared || done.sale) setEarlier((previous) => [done, ...previous]);
        setStage({ plan: following, next: next.slice(1) });
      }
    });
  const openEntry = ({ file: found, folder }: Entry) => {
    if (found) return setFile(<FilePreview file={found} onClose={() => setFile(null)} />);
    go(`/drive/${folder.id}`);
    onClose();
  };

  return (
    <dialog ref={dialog} onClose={onClose} onClick={(event) => event.target === dialog.current && onClose()} aria-label="Search and commands"
      className="mx-auto mt-[min(12vh,7rem)] mb-auto w-[calc(100%-1.5rem)] max-w-2xl border border-ink bg-card p-0 text-ink">
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!busy && text.trim()) ask(text);
      }} className="flex items-center gap-1 border-b border-line px-2 py-2 sm:gap-2 sm:pl-5 sm:pr-2.5">
        <Search size={19} className="hidden shrink-0 text-muted sm:block" aria-hidden />
        <input ref={box} autoFocus readOnly={busy} enterKeyHint="send" value={text} onChange={(event) => (setText(event.target.value), setStage(undefined), setEarlier([]))} placeholder="Share my project folder with the team until Friday" aria-label="Search, or tell Meridio what to do"
          className="min-h-12 min-w-0 flex-1 bg-transparent px-2 text-[17px] outline-none placeholder:text-muted/60" />
        <VoiceButton onWords={ask} />
        <Button type="submit" variant="primary" className="min-h-11 shrink-0 max-sm:px-3" disabled={!text.trim()} busy={busy} title="Send to Meridio (Enter)">
          {!busy && <Send size={16} className="hidden sm:block" aria-hidden />}Send
        </Button>
      </form>
      <div className="flex max-h-[65dvh] flex-col gap-4 overflow-y-auto p-4 sm:p-5" aria-live="polite">
        <ErrorNote error={error ?? unreadable} />
        {!stage && !text && (
          <div className="flex flex-col gap-1">
            {suggestions(branches ?? [], here).map((example) => (
              <button key={example} type="button" onClick={() => (example.endsWith(" ") ? (setText(example), box.current?.focus()) : ask(example))} className="px-3 py-2.5 text-left text-[15px] hover:bg-action-soft">
                {example.trimEnd()}{example.endsWith(" ") && "…"}
              </button>
            ))}
          </div>
        )}
        {!stage && text && (hits.length > 0 ? <Hits hits={hits} onOpen={openEntry} /> : !busy && <p className="px-1 text-sm text-muted">Select Send or press Enter to ask Meridio.</p>)}
        {stage && "plan" in stage && (
          <PlanView plan={stage.plan} busy={busy} onOpen={openEntry} onFile={setFile}
            onAnswer={(intent) => void run(() => plan([intent, ...stage.next]))} onAsk={ask} onAgree={(confirm, chosen) => agree(confirm, chosen, stage.next)} onCancel={() => setStage(undefined)} />
        )}
        {(stage && "done" in stage ? [stage.done, ...earlier] : earlier).map((done) => (
          <div key={done.shared?.transactions[0]?.tx ?? done.sale ?? done.text} className="flex flex-col gap-3">
            {done.interrupted && <p role="alert" className="bg-danger-soft px-4 py-3 text-sm text-danger">{done.text}</p>}
            {!done.shared && <p className="flex items-center gap-2 font-medium"><Check size={18} className="shrink-0 text-private" aria-hidden />{done.text}</p>}
            {done.link && <SendLink url={`${location.origin}/l#${done.link}`} title="A file for you" />}
            {done.shared && <AccessReceipt {...done.shared} />}
            {done.sale && <SendLink url={shopLink(done.sale)} title="For sale on Meridio" />}
          </div>
        ))}
      </div>
      <p className="flex items-center gap-2 border-t border-line px-5 py-3 text-[13px] text-muted">
        <ShieldCheck size={15} className="shrink-0" aria-hidden />
        {unread > 0 ? `Reading ${unread} ${unread === 1 ? "file" : "files"} on this device, so you can search inside them` : "Search, voice and commands all run on this device."}
      </p>
      {file}
    </dialog>
  );
}

function Hits({ hits, onOpen }: { hits: Hit[]; onOpen: (entry: Entry) => void }) {
  return (
    <ul className="flex flex-col">
      {hits.map(({ entry, quote }) => (
        <li key={entry.key}>
          <button type="button" onClick={() => onOpen(entry)} className="flex w-full items-center gap-3 px-2.5 py-2.5 text-left hover:bg-action-soft">
            {entry.file ? <FileIcon type={entry.file.type} name={entry.name} /> : <KindIcon kind={entry.folder.kind} />}
            <span className="min-w-0">
              <strong className="block truncate font-semibold">{entry.name}</strong>
              <span className="block truncate text-[13px] text-muted">{quote ?? (entry.path.join(", ") || "My drive")}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

interface PlanProps {
  plan: Plan;
  busy: boolean;
  onOpen: (entry: Entry) => void;
  onFile: (dialog: ReactNode) => void;
  onAnswer: (intent: Intent) => void;
  onAsk: (words: string) => void;
  onAgree: (plan: Confirm, chosen: string[]) => void;
  onCancel: () => void;
}

function PlanView({ plan, busy, onOpen, onFile, onAnswer, onAsk, onAgree, onCancel }: PlanProps) {
  switch (plan.kind) {
    case "found":
      return plan.hits.length > 0 ? <Hits hits={plan.hits} onOpen={onOpen} /> : <p className="px-1 text-sm text-muted">Nothing in your drive matches that.</p>;
    case "nothing":
      return <p className="px-1 text-[15px]">{plan.text}</p>;
    case "examples":
      return (
        <div className="flex flex-col gap-1">
          <p className="px-3 pb-1 text-[15px]">{plan.text}</p>
          {plan.examples.map((example) => <button key={example} type="button" onClick={() => onAsk(example)} className="px-3 py-2.5 text-left text-[15px] hover:bg-action-soft">{example}</button>)}
        </div>
      );
    case "check":
      return <CheckView file={plan.file} onFile={onFile} />;
    case "access":
      return (
        <ul className="flex flex-col divide-y divide-line">
          {plan.things.map(({ id, name, access: { members, sale, rule, nextOwner } }) => (
            <li key={id} className="flex flex-col gap-1 py-3 first:pt-0">
              <strong className="font-semibold">{name}</strong>
              {members.map((member) => <span key={member.id} className="text-sm text-muted">{member.label}. {member.kind === "buyer" ? "Paid for it" : ROLE[member.role]}. {formatUntil(member.until)}</span>)}
              {sale && <span className="text-sm text-muted">Anyone who pays {formatAmount(sale.price)} {tokenName(sale.token)}</span>}
              {rule.tag !== "Closed" && <span className="text-sm text-muted">Anyone a public rule lets in</span>}
              {nextOwner && <span className="text-sm text-muted">Offered to {nextOwner.name ?? "somebody"}, as its next owner</span>}
            </li>
          ))}
        </ul>
      );
    case "ask":
      return <Question key={plan.question} plan={plan} onAnswer={onAnswer} />;
    case "confirm":
      return <ConfirmView key={plan.title} plan={plan} busy={busy} onAgree={onAgree} onCancel={onCancel} />;
  }
}

function CheckView({ file, onFile }: { file: FileEntry; onFile: (dialog: ReactNode) => void }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <p><strong className="font-semibold">{file.name}</strong> {file.version > 1 ? `has been changed ${file.version - 1} ${file.version === 2 ? "time" : "times"}. ${file.by.name} saved the newest version.` : "hasn’t been changed since it was uploaded."}</p>
      <Button onClick={() => onFile(<VersionsDialog file={file} canWrite={false} onClose={() => onFile(null)} />)}>See versions, or check a copy</Button>
    </div>
  );
}

function Question({ plan, onAnswer }: { plan: Extract<Plan, { kind: "ask" }>; onAnswer: (intent: Intent) => void }) {
  const [typed, setTyped] = useState("");
  return (
    <form className="flex flex-col gap-3" onSubmit={(event) => (event.preventDefault(), typed.trim() && onAnswer(plan.answer(typed.trim().toLowerCase())))}>
      <p className="font-medium">{plan.question}</p>
      <div className="flex flex-wrap gap-2">{plan.choices.map((choice) => <Button key={choice} onClick={() => onAnswer(plan.answer(choice))}>{choice}</Button>)}</div>
      {plan.typed && (
        <div className="flex gap-2">
          <input value={typed} onChange={(event) => setTyped(event.target.value)} aria-label={plan.question} placeholder={plan.typed} autoCapitalize="none" className="min-w-0 flex-1 border border-ink px-3.5 py-2 text-sm" />
          <Button type="submit" variant="primary" disabled={!typed.trim()}>Continue</Button>
        </div>
      )}
    </form>
  );
}

/** Exactly what will happen, and to what. Nothing happens before the person agrees. */
function ConfirmView({ plan, busy, onAgree, onCancel }: { plan: Confirm; busy: boolean; onAgree: (plan: Confirm, chosen: string[]) => void; onCancel: () => void }) {
  const { receipts } = useApp();
  const [selection, setSelection] = useState({ plan, chosen: plan.chosen });
  const chosen = selection.plan === plan ? selection.chosen : plan.chosen;
  const only = plan.pick === "one";
  const toggle = (id: string) => setSelection({ plan, chosen: only ? [id] : chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id] });
  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => (event.preventDefault(), onAgree(plan, chosen))}>
      <h2 className="text-xl font-semibold tracking-tight">{plan.title}</h2>
      <fieldset className="flex flex-col gap-1.5" disabled={busy}>
        <legend className="sr-only">{only ? "Which one" : "Which ones"}</legend>
        {plan.options.map(({ id, label, detail }) => (
          <label key={id} className={cx("flex items-center gap-3 border border-ink px-3.5 py-2.5", chosen.includes(id) ? "bg-action-soft" : "hover:bg-paper")}>
            <input type={only ? "radio" : "checkbox"} name="target" checked={chosen.includes(id)} onChange={() => toggle(id)} className="size-4 accent-action" />
            <span className="min-w-0"><strong className="block truncate font-semibold">{label}</strong><span className="block text-[13px] text-muted">{detail}</span></span>
          </label>
        ))}
      </fieldset>
      {plan.notes.map((note) => <p key={note} className="text-sm">{note}</p>)}
      {plan.limits && <p className="flex gap-2 bg-ticket px-3.5 py-2.5 text-sm"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-stamp" aria-hidden />The assistant can only {plan.limits}. Stellar blocks anything else.</p>}
      <div className="sticky -bottom-4 -mx-4 -mb-4 flex items-center justify-end gap-2 border-t border-line bg-card px-4 py-3 sm:-bottom-5 sm:-mx-5 sm:-mb-5 sm:px-5">
        <span role="status" className="mr-auto text-sm text-muted">{busy && (receipts.find(({ state }) => state === "working")?.steps.at(-1)?.label ?? "Asking Stellar")}</span>
        <Button variant="quiet" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button type="submit" variant={plan.danger ? "danger" : "primary"} busy={busy} disabled={chosen.length === 0}>{plan.button}</Button>
      </div>
    </form>
  );
}

function VoiceButton({ onWords }: { onWords: (words: string) => void }) {
  const [recording, setRecording] = useState<Recording>();
  const [downloaded, setDownloaded] = useState<number>();
  const { busy, error, run } = useAction();
  const listen = () =>
    void run(async () => {
      const started = await record();
      setRecording(started);
      const audio = await started.audio.finally(() => setRecording(undefined));
      const words = await transcribe(audio, setDownloaded).finally(() => setDownloaded(undefined));
      if (words) onWords(words);
    });
  const status = recording ? "Listening" : error instanceof Error ? error.message : downloaded !== undefined && downloaded < 1 ? `Getting the voice model, ${Math.round(downloaded * 100)}%` : busy ? "Writing it down" : "";
  return (
    <span className="flex shrink-0 items-center gap-2">
      <span role="status" className="max-w-24 text-right text-[13px] text-muted empty:hidden sm:max-w-40">{status}</span>
      <button type="button" onClick={recording ? recording.stop : listen} disabled={busy && !recording} aria-label={recording ? "Stop listening" : "Speak"} title={recording ? "Stop listening" : "Speak"}
        className={cx("grid size-11 place-items-center", recording ? "animate-pulse bg-gold text-ink" : "text-muted hover:bg-paper hover:text-ink")}>
        {recording ? <Square size={16} aria-hidden /> : busy ? <LoaderCircle size={18} className="animate-spin" aria-hidden /> : <Mic size={19} aria-hidden />}
      </button>
    </span>
  );
}
