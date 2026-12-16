import { type Branch, type Folder, formatAmount, isAddress, parseAmount } from "@meridio/core";
import { type FormEvent, type ReactNode, useState } from "react";
import { drive, network, ownerSigner, useAction, useLoad } from "../lib/app.tsx";
import { tokenName } from "../lib/format.ts";
import { usePerson } from "./ShareDialog.tsx";
import { Button, Dialog, ErrorNote, Field, inputClass, Picker } from "./ui.tsx";

interface FormDialogProps {
  title: string;
  action: string;
  ready?: boolean;
  danger?: boolean;
  onSubmit: () => Promise<unknown>;
  onClose: () => void;
  children: ReactNode;
}

/** A dialog that does one thing and closes when it worked. */
export function FormDialog({ title, action, ready = true, danger = false, onSubmit, onClose, children }: FormDialogProps) {
  const { busy, error, run } = useAction();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    if (await run(onSubmit)) onClose();
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
        {children}
        <ErrorNote error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} busy={busy} disabled={!ready}>{action}</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function RenameDialog({ name, onRename, onClose }: { name: string; onRename: (name: string) => Promise<unknown>; onClose: () => void }) {
  const [next, setNext] = useState(name);
  return (
    <FormDialog title="Rename" action="Rename" ready={next.trim() !== "" && next !== name} onSubmit={() => onRename(next.trim())} onClose={onClose}>
      <Field label="Name" hint="Encrypted. Only people with access see it."><input className={inputClass} value={next} onChange={(event) => setNext(event.target.value)} maxLength={120} autoFocus /></Field>
    </FormDialog>
  );
}

interface NewFolderProps {
  parent: Folder;
  kind?: "folder" | "team";
  onMade: (folder: Folder) => void;
  onClose: () => void;
}

export function NewFolderDialog({ parent, kind = "folder", onMade, onClose }: NewFolderProps) {
  const [name, setName] = useState("");
  const [follows, setFollows] = useState(true);
  const isTop = parent.id === drive.home;
  const make = async () => onMade(await drive.createFolder(parent.id, name.trim(), kind, follows));
  return (
    <FormDialog title={kind === "team" ? "New team" : "New folder"} action="Create" ready={name.trim() !== ""} onSubmit={make} onClose={onClose}>
      <Field label="Name" hint="Encrypted. Only people with access see it.">
        <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder={kind === "team" ? "Design team" : "College"} autoFocus />
      </Field>
      {!isTop && parent.role === "owner" && (
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-action" checked={follows} onChange={(event) => setFollows(event.target.checked)} />
          <span>Same people as {parent.name}<span className="block text-[13px] text-muted">{follows ? "Whoever can open that folder can open this one." : "Only you, until you share it."}</span></span>
        </label>
      )}
    </FormDialog>
  );
}

interface MoveProps {
  title: string;
  /** Whether it can go there. */
  fits: (place: Branch) => boolean;
  /** The folder being moved, which can't go into itself or anything in it. */
  inside?: string;
  onMove: (to: string) => Promise<unknown>;
  onClose: () => void;
}

export function MoveDialog({ title, fits, inside, onMove, onClose }: MoveProps) {
  const { data } = useLoad("everything", drive.everything);
  const [to, setTo] = useState("");
  const isInside = (id: string | null): boolean => id !== null && (id === inside || isInside(data?.find(({ folder }) => folder.id === id)?.folder.parent ?? null));
  const places = data?.filter((place) => place.folder.kind === "folder" && fits(place) && !isInside(place.folder.id));
  return (
    <FormDialog title={title} action="Move" ready={to !== ""} onSubmit={() => onMove(to)} onClose={onClose}>
      <Field label="To" hint="Whoever can open that folder can open this too. People it was shared with by itself keep their access.">
        <select className={inputClass} value={to} onChange={(event) => setTo(event.target.value)}>
          <option value="">{!places ? "Looking for your folders" : places.length > 0 ? "Choose a folder" : "Make another folder first"}</option>
          {places?.map(({ folder, path }) => <option key={folder.id} value={folder.id}>{[...path, folder.name].join(" / ")}</option>)}
        </select>
      </Field>
    </FormDialog>
  );
}

export function GiveDialog({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const [who, setWho] = useState("");
  const person = usePerson(who);
  return (
    <FormDialog title={`Give ${name} away`} action="Offer it" ready={Boolean(person.found)} onSubmit={async () => drive.offerOwnership(await ownerSigner(), id, person.found!)} onClose={onClose}>
      <p className="text-sm text-muted">They become the owner once they accept. You lose access then, and only they could give it back. You’ll confirm with your passkey or wallet.</p>
      <Field label="Their Meridio name" hint={<span aria-live="polite">{person.hint}</span>}><input className={inputClass} value={who} onChange={(event) => setWho(event.target.value)} autoCapitalize="none" autoComplete="off" spellCheck={false} autoFocus /></Field>
    </FormDialog>
  );
}

export function GuardDialog({ folder: { id, name, guarded }, onClose }: { folder: Folder; onClose: () => void }) {
  return (
    <FormDialog title={guarded ? "Turn off extra protection?" : `Protect ${name} further`} action={guarded ? "Turn off" : "Turn on"} danger={guarded} onSubmit={async () => drive.setGuard(await ownerSigner(), id, !guarded)} onClose={onClose}>
      <p className="text-sm text-muted">
        {guarded
          ? "After this, managers can let people in again, and one signature is enough."
          : "From then on, letting anyone in also needs a second, quantum-safe signature (ML-DSA) that only you can make. Managers can still remove people. Use it for what must stay private for decades."}
      </p>
    </FormDialog>
  );
}

export function SendMoneyDialog({ has, onClose }: { has: Record<string, bigint>; onClose: () => void }) {
  const [token, setToken] = useState(network.usdc);
  const [typed, setTyped] = useState("");
  const [who, setWho] = useState("");
  const to = who.trim();
  const toAddress = isAddress(to);
  const person = usePerson(toAddress ? "" : to);
  const amount = parseAmount(typed);
  const most = has[token] ?? 0n;
  const fits = amount !== undefined && amount > 0n && amount <= most;
  return (
    <FormDialog title="Send money" action="Send" ready={fits && (toAddress || Boolean(person.found))} onSubmit={async () => drive.send(await ownerSigner(), token, to, amount!)} onClose={onClose}>
      <Picker label="Currency" value={token} options={[[network.usdc, "USDC"], [network.xlm, "XLM"]]} onPick={setToken} />
      <Field label="Amount" hint={<span aria-live="polite">{typed && !fits ? <span className="text-danger">Enter an amount up to {formatAmount(most)}.</span> : `You have ${formatAmount(most)} ${tokenName(token)}.`}</span>}>
        <input className={inputClass} value={typed} onChange={(event) => setTyped(event.target.value)} inputMode="decimal" autoComplete="off" autoFocus />
      </Field>
      <Field label="To" hint={<span aria-live="polite">{toAddress ? "Check every character. A payment can’t be taken back." : to ? person.hint : "A Meridio name or a Stellar address."}</span>}>
        <input className={inputClass} value={who} onChange={(event) => setWho(event.target.value)} autoCapitalize="none" autoComplete="off" spellCheck={false} />
      </Field>
    </FormDialog>
  );
}
