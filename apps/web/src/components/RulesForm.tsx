import { useState, type FormEvent } from "react";
import { canUsePasskeys } from "../lib/passkey.ts";
import { useAccount } from "../lib/useAccount.ts";
import type { Rules } from "../lib/useSender.ts";
import { readMoney } from "../lib/words.ts";
import { Dialog } from "./Dialog.tsx";

const HOUR = 3600;
const LASTS = [HOUR, 24 * HOUR, 168 * HOUR, 720 * HOUR];
export const duration = (seconds: number) =>
  seconds === HOUR ? "1 hour" : seconds === 24 * HOUR ? "24 hours" : seconds / (24 * HOUR) + " days";

function Choice({ title, options, value, format, onChange }: {
  title: string;
  options: number[];
  value: number;
  format: (number: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <fieldset className="choice">
      <legend>{title}</legend>
      {options.map(option => (
        <label key={option}>
          <input type="radio" name={title} checked={value === option} onChange={() => onChange(option)} />
          <span>{format(option)}</span>
        </label>
      ))}
    </fieldset>
  );
}

interface Props {
  rules: Rules;
  published?: boolean;
  onSave: (rules: Rules) => void;
  onClose: () => void;
}

export function RulesForm({ rules, published, onSave, onClose }: Props) {
  const mine = useAccount();
  const [draft, setDraft] = useState(rules);
  const [price, setPrice] = useState(() => {
    if (!rules.sale) return "";
    const digits = String(rules.sale.price).padStart(8, "0");
    return (digits.slice(0, -7) + "." + digits.slice(-7)).replace(/\.?0+$/, "");
  });
  const [wrongPrice, setWrongPrice] = useState(false);
  const selling = price.trim() !== "";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const { sale: _, ...free } = draft;
    if (!selling) return onSave(free);
    const amount = readMoney(price);
    setWrongPrice(!amount);
    if (!amount) return;
    const seller = mine.account ?? (await mine.create());
    if (seller) onSave({ ...free, opens: 1, sale: { price: amount, seller: seller.address } });
  };
  return (
    <Dialog title="Transfer settings" onClose={onClose}>
      <form className="rules" onSubmit={submit}>
        {!selling && <Choice title="People who can open" options={[1,5,25,100]} format={String}
          value={draft.opens} onChange={opens => setDraft({ ...draft, opens })} />}
        <Choice title="Link expires after" options={LASTS} format={duration}
          value={draft.lasts} onChange={lasts => setDraft({ ...draft, lasts })} />
        <label className="field">
          Note to recipient
          <input value={draft.note} maxLength={200} placeholder="Optional, visible before opening" onChange={e => setDraft({ ...draft, note: e.target.value })} />
        </label>
        {canUsePasskeys() && (
          <label className="field">
            Price in test XLM
            <input value={price} inputMode="decimal" placeholder="Leave blank to share for free"
              aria-invalid={wrongPrice} aria-describedby={selling ? "price-help" : undefined}
              onChange={e => { setPrice(e.target.value); setWrongPrice(false); }} />
          </label>
        )}
        {selling && (
          <p className="hint" id="price-help">
            {wrongPrice ? "Enter a positive amount, such as 2.5." : "One buyer can pay to unlock this transfer on Stellar Testnet."}
            {mine.account === null && <> Create a passkey when you save, or <button type="button" className="link" disabled={mine.busy} onClick={mine.find}>use an existing passkey</button>.</>}
          </p>
        )}
        {selling && mine.problem && <p role="alert">{mine.problem}</p>}
        {published && <p className="hint">Saving replaces your link and QR code. Send the new one to your recipient.</p>}
        <div className="actions">
          <button type="button" className="button quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="button" disabled={mine.busy || (selling && mine.account === undefined)}>
            {mine.busy ? "Checking passkey…" : published ? "Replace link" : "Save settings"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
