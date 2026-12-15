import { toBase64Url, total } from "@meridio/core";
import { Plus, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useLocation } from "wouter";
import { GetBalance } from "../components/GetBalance.tsx";
import { meridio } from "../lib/meridio.ts";
import { canUsePasskeys } from "../lib/passkey.ts";
import { shelf } from "../lib/shelf.ts";
import { useAccount } from "../lib/useAccount.ts";
import { money, readMoney } from "../lib/words.ts";

const DAY = 24 * 60 * 60;
const OFFER_LASTS = 7 * DAY;
const MAX_STAGES = 12;

interface Stage {
  key: number;
  name: string;
  amount: string;
}

const amountOf = (text: string) => readMoney(text) ?? 0n;

export function NewDeal() {
  const mine = useAccount();
  const [, go] = useLocation();
  const [words, setWords] = useState({ title: "", scope: "", maker: "", client: "" });
  const [deposit, setDeposit] = useState("");
  const [stages, setStages] = useState<Stage[]>([{ key: 0, name: "", amount: "" }]);
  const [days, setDays] = useState(30);
  const [review, setReview] = useState(3);
  const [wrong, setWrong] = useState<string>();

  const write = (field: keyof typeof words) => ({
    value: words[field],
    onChange: (e: { target: { value: string } }) => setWords({ ...words, [field]: e.target.value }),
  });
  const change = (key: number, next: Partial<Stage>) => setStages(stages.map((s) => (s.key === key ? { ...s, ...next } : s)));
  const sum = total({ deposit: amountOf(deposit), stages: stages.map((s) => amountOf(s.amount)) });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!mine.account) return;
    const { payer } = mine.account;
    if (deposit.trim() && !readMoney(deposit)) return setWrong("Enter the deposit as a number, such as 25, or leave it empty.");
    if (stages.some((s) => !readMoney(s.amount))) return setWrong("Give every stage an amount above zero.");
    setWrong(undefined);
    const secret = await mine.run(() =>
      meridio.deals.offer(
        {
          agreement: { ...words, stages: stages.map((s) => s.name) },
          deposit: amountOf(deposit),
          stages: stages.map((s) => amountOf(s.amount)),
          lasts: days * DAY,
          review: review * DAY,
          signBy: Math.floor(Date.now() / 1000) + OFFER_LASTS,
        },
        payer,
      ),
    );
    if (!secret) return;
    const code = toBase64Url(secret);
    await shelf.save({ kind: "deal", secret: code, title: words.title, other: words.client, amount: sum, at: Date.now() });
    go(`/d#${code}`);
  };

  return (
    <main className="desk">
      <form className="sheet" onSubmit={submit}>
        <h1>New deal</h1>
        <p className="hint">Only people with the link can read it. Stellar sees the amounts and dates, never the words.</p>

        <label className="field">
          What is this deal for?
          <input {...write("title")} required maxLength={80} placeholder="Brand identity for Northwind" />
        </label>
        <div className="pair">
          <label className="field">
            Your name
            <input {...write("maker")} required maxLength={60} autoComplete="name" />
          </label>
          <label className="field">
            Client’s name
            <input {...write("client")} required maxLength={60} autoComplete="off" />
          </label>
        </div>
        <label className="field">
          What you’ll deliver
          <textarea {...write("scope")} required maxLength={5000} rows={5} placeholder="Say what’s included, what isn’t, and how many rounds of changes." />
        </label>

        <fieldset className="stages">
          <legend>How you get paid, in test XLM</legend>
          <div className="stage">
            <span>Deposit, paid when they sign</span>
            <input aria-label="Deposit in XLM" inputMode="decimal" placeholder="0" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
          </div>
          {stages.map((stage, i) => (
            <div className="stage" key={stage.key}>
              <input aria-label={`Name of stage ${i + 1}`} required maxLength={60} placeholder={i === 0 ? "First draft" : "Final files"} value={stage.name} onChange={(e) => change(stage.key, { name: e.target.value })} />
              <input aria-label={`Amount for stage ${i + 1} in XLM`} required inputMode="decimal" placeholder="0" value={stage.amount} onChange={(e) => change(stage.key, { amount: e.target.value })} />
              {stages.length > 1 && (
                <button type="button" className="icon-button" aria-label={`Remove stage ${i + 1}`} onClick={() => setStages(stages.filter((s) => s !== stage))}><X size={16} /></button>
              )}
            </div>
          ))}
          <div className="sum">
            {stages.length < MAX_STAGES && (
              <button type="button" className="link" onClick={() => setStages([...stages, { key: Date.now(), name: "", amount: "" }])}><Plus size={16} />Add a stage</button>
            )}
            <strong>{money(sum)}</strong>
          </div>
        </fieldset>

        <div className="pair">
          <label className="field">
            Time to finish
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[7, 14, 30, 60, 90].map((n) => <option key={n} value={n}>{n} days</option>)}
            </select>
          </label>
          <label className="field">
            Time to answer a delivery
            <select value={review} onChange={(e) => setReview(Number(e.target.value))}>
              {[1, 3, 7].map((n) => <option key={n} value={n}>{n === 1 ? "1 day" : `${n} days`}</option>)}
            </select>
          </label>
        </div>
        <p className="hint">If your client doesn’t answer in time, you’re paid for that delivery. If you don’t finish in time, they get back what’s left.</p>

        {(wrong ?? mine.problem) && <p role="alert">{wrong ?? mine.problem}</p>}
        {!canUsePasskeys() && <p role="alert">This browser doesn’t support passkeys, which signing needs. Try another browser.</p>}
        {canUsePasskeys() && mine.account === null && <GetBalance mine={mine} />}
        {mine.account && (
          <div className="actions">
            <button type="submit" className="button" disabled={mine.busy}>{mine.busy ? "Signing…" : "Sign and get the link"}</button>
          </div>
        )}
      </form>
    </main>
  );
}
