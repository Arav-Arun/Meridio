import { type Deal, type Delivery, dealLink, total } from "@meridio/core";
import { FileLock2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { meridio } from "../lib/meridio.ts";
import type { MyAccount } from "../lib/passkey.ts";
import type { UseAccount } from "../lib/useAccount.ts";
import { fileList, money, readMoney, size, when } from "../lib/words.ts";
import { Code } from "./Code.tsx";
import { CopyLink } from "./CopyLink.tsx";
import { Dialog } from "./Dialog.tsx";
import { GetBalance } from "./GetBalance.tsx";
import { OpenedFiles } from "./OpenedFiles.tsx";
import { useFiles } from "./useFiles.tsx";

type Act = (work: () => Promise<{ tx?: string }>) => Promise<void>;
interface Props {
  deal: Deal;
  account: MyAccount;
  busy: boolean;
  act: Act;
}

/** The maker's view until the client signs. */
export function ShareOffer({ deal, account, busy, act }: Props) {
  const link = dealLink(location.origin, deal.keys.secret);
  return (
    <>
      <h2>Send it to {deal.agreement.client}</h2>
      <p className="hint">They can sign until {when(deal.terms.signBy)}. Nothing is paid and nothing is public until they do.</p>
      <Code text={link} label="QR code to open this deal" />
      <div className="actions">
        <CopyLink link={link} />
        <button type="button" className="button quiet" disabled={busy} onClick={() => act(() => meridio.deals.withdraw(deal, account.payer))}>Take it back</button>
      </div>
    </>
  );
}

/** The client's view until they sign. */
export function SignOffer({ deal, mine, act }: { deal: Deal; mine: UseAccount; act: Act }) {
  const { account, busy, run, setBalance } = mine;
  const { agreement, terms } = deal;
  const price = total(terms);
  const held = price - terms.deposit;
  return (
    <>
      <h2>{money(price)}</h2>
      <p className="hint">
        {terms.deposit > 0n && <>{money(terms.deposit)} goes to {agreement.maker} when you sign. </>}
        {money(held)} is held until you accept the work. Whatever isn’t delivered on time comes back to you.
      </p>
      {account === null && <GetBalance mine={mine} />}
      {account && account.balance < price && (
        <>
          <p className="hint">You have {money(account.balance)}. Test XLM is free.</p>
          <div className="actions">
            <button type="button" className="button" disabled={busy} onClick={() => run(async () => setBalance(await meridio.topUp(account.address)))}>{busy ? "Adding…" : "Add test XLM"}</button>
          </div>
        </>
      )}
      {account && account.balance >= price && (
        <div className="actions">
          <button type="button" className="button" disabled={busy} onClick={() => act(() => meridio.deals.sign(deal, account.payer))}>{busy ? "Signing on Stellar…" : "Sign with passkey"}</button>
        </div>
      )}
    </>
  );
}

/** The maker hands in the next stage. */
export function Deliver({ deal, account, busy, act }: Props) {
  const { agreement, deliveries, signed, terms } = deal;
  const stage = signed!.paid;
  const [chosen, setChosen] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [progress, setProgress] = useState(0);
  const files = useFiles(setChosen, !busy);
  const asked = deliveries.findLast((d) => d.stage === stage)?.changes;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void act(() => meridio.deals.deliver(deal, chosen, note.trim(), account.payer, ({ step, done }) => step === "upload" && setProgress(done)));
  };
  return (
    <form onSubmit={submit}>
      <h2>Deliver {agreement.stages[stage]}</h2>
      {asked && <blockquote><strong>{agreement.client} asked for changes</strong>{asked}</blockquote>}
      <p className="hint">{agreement.client} sees the file names but can’t open anything until they accept. Then {money(terms.stages[stage]!)} reaches you in the same step.</p>
      {files.picker}
      <button type="button" className="pick" data-over={files.over} disabled={busy} onClick={files.choose}>
        {chosen.length ? <><strong>{fileList(chosen.map((f) => f.name))}</strong><span>{size(chosen.reduce((n, f) => n + f.size, 0))}</span></> : <strong>Choose files</strong>}
      </button>
      {files.problem && <p role="alert">{files.problem}</p>}
      <label className="field">
        Note, optional
        <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </label>
      {busy && progress > 0 && progress < 1 && <progress value={progress} max={1} aria-label="Uploading" />}
      <div className="actions"><button type="submit" className="button" disabled={busy || chosen.length === 0}>{busy ? "Delivering…" : "Deliver locked files"}</button></div>
    </form>
  );
}

/** The client answers a delivery. */
export function Review({ deal, delivery, account, busy, act }: Props & { delivery: Delivery }) {
  const [note, setNote] = useState<string>();
  const { agreement, signed, terms } = deal;
  const { files, note: message } = delivery.envelope.about;
  const price = money(terms.stages[delivery.stage]!);
  return (
    <>
      <h2>{agreement.stages[delivery.stage]} is here</h2>
      <ul className="locked">{files.map((f, i) => <li key={i}><FileLock2 size={18} /><strong>{f.name}</strong><span>{size(f.size)}</span></li>)}</ul>
      {message && <blockquote>{message}</blockquote>}
      <p className="hint">Accepting pays {agreement.maker} {price} and unlocks the files together. Answer by {when(signed!.reviewEnds!)}, or it counts as accepted.</p>
      {note === undefined ? (
        <div className="actions">
          <button type="button" className="button" disabled={busy} onClick={() => act(() => meridio.deals.accept(deal, delivery, account.payer))}>{busy ? "Paying…" : `Accept and pay ${price}`}</button>
          <button type="button" className="button quiet" disabled={busy} onClick={() => setNote("")}>Ask for changes</button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void act(() => meridio.deals.askChanges(deal, delivery, note.trim(), account.payer)); }}>
          <label className="field">What should change?<textarea autoFocus required rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="actions">
            <button type="submit" className="button" disabled={busy}>{busy ? "Sending…" : "Send it back"}</button>
            <button type="button" className="button quiet" disabled={busy} onClick={() => setNote(undefined)}>Cancel</button>
          </div>
        </form>
      )}
    </>
  );
}

/** Work that has been paid for. Both sides can open it again. */
export function PaidFiles({ deal, run, busy }: { deal: Deal; run: UseAccount["run"]; busy: boolean }) {
  const [opened, setOpened] = useState<Record<string, File[]>>({});
  const paid = deal.deliveries.filter((d) => d.half);
  if (paid.length === 0) return null;
  return (
    <section className="panel">
      <h2>Unlocked files</h2>
      {paid.map((delivery) => {
        const files = opened[delivery.envelope.blob];
        const { about, blob } = delivery.envelope;
        return files ? <OpenedFiles key={blob} files={files} /> : (
          <div className="what" key={blob}>
            <strong>{deal.agreement.stages[delivery.stage]}: {fileList(about.files.map((f) => f.name))}</strong>
            <button type="button" className="button small" disabled={busy} onClick={() => run(async () => {
              const unlocked = await meridio.deals.open(delivery);
              setOpened((now) => ({ ...now, [blob]: unlocked }));
            })}>Open</button>
          </div>
        );
      })}
    </section>
  );
}

/** Ending early takes both signatures, so one side proposes and the other agrees. */
export function EndEarly({ deal, account, busy, act }: Props) {
  const [asking, setAsking] = useState(false);
  const [amount, setAmount] = useState("");
  const [wrong, setWrong] = useState(false);
  const { agreement, signed, split, terms } = deal;
  const held = signed!.held;
  const other = account.address === terms.maker ? agreement.client : agreement.maker;
  const propose = (toMaker: bigint) => act(() => meridio.deals.split(deal, toMaker, account.payer));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const toMaker = /^0*$/.test(amount.trim()) ? 0n : readMoney(amount);
    if (toMaker === undefined || toMaker > held) return setWrong(true);
    setWrong(false);
    void propose(toMaker).then(() => setAsking(false));
  };
  const theirs = split && split.from !== account.address;
  return (
    <section className="panel early">
      {split && (
        <p>{theirs ? `${other} wants to end the deal` : `Waiting for ${other} to agree to end the deal`}. {money(split.toMaker)} would go to {agreement.maker} and {money(held - split.toMaker)} back to {agreement.client}.</p>
      )}
      {theirs && <button type="button" className="button small" disabled={busy} onClick={() => propose(split.toMaker)}>Agree and end it</button>}
      <button type="button" className="link" disabled={busy} onClick={() => setAsking(true)}>{split ? "Suggest another amount" : "End this deal early"}</button>
      {asking && (
        <Dialog title="End this deal early" onClose={() => setAsking(false)}>
          <form onSubmit={submit}>
            <p className="hint">{money(held)} is still held. Choose how much of it goes to {agreement.maker}. The rest goes back to {agreement.client}. It happens once {other} agrees.</p>
            <label className="field">Amount for {agreement.maker}, in XLM<input inputMode="decimal" required autoFocus value={amount} aria-invalid={wrong} onChange={(e) => setAmount(e.target.value)} /></label>
            {wrong && <p role="alert">Enter an amount from 0 to {money(held)}.</p>}
            <div className="actions"><button type="submit" className="button" disabled={busy}>{busy ? "Signing…" : `Propose to ${other}`}</button></div>
          </form>
        </Dialog>
      )}
    </section>
  );
}
