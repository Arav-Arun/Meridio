import { formatAmount, parseAmount, type NewSale, type Place } from "@meridio/core";
import { Plus, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { drive, network, useAction, useApp, useLoad } from "../lib/app.tsx";
import { payeeProblem, splitPrice } from "../lib/split.ts";
import { tokenName } from "../lib/format.ts";
import { SendLink } from "./SendLink.tsx";
import { Button, Dialog, ErrorNote, Field, inputClass, Picker, Skeleton } from "./ui.tsx";

const DAYS = [[0, "Forever"], [7, "A week"], [30, "A month"], [365, "A year"]] as const;

interface Props {
  place: Place;
  name: string;
  /** The folder that is or was for sale, if there is one already. */
  existing: string | null;
  onClose: () => void;
}

export const shopLink = (id: string): string => `${location.origin}/buy/${id}`;

export function SellDialog(props: Props) {
  const { existing, onClose, name } = props;
  const { data, error } = useLoad(existing && `access:${existing}`, () => drive.accessList(existing!));
  const [made, setMade] = useState<string>();
  const { busy, error: failed, run } = useAction();
  const selling = made ?? (data?.sale ? existing : null);
  if (selling) {
    return (
      <Dialog title={`${name} is for sale`} onClose={onClose}>
        <p className="text-sm text-muted">Anyone with this link can buy it. They get in as soon as Stellar has moved the money, and keep what they paid for if you stop selling.</p>
        <SendLink url={shopLink(selling)} title={name} />
        <ErrorNote error={failed} />
        <div className="flex justify-between gap-2">
          <Button variant="quiet" className="text-danger" busy={busy} onClick={() => void run(async () => (await drive.stopSelling(selling), onClose()))}>Stop selling</Button>
          <Button variant="primary" onClick={onClose}>Done</Button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title={`Sell ${name}`} onClose={onClose}>
      <ErrorNote error={error} />
      {existing && !data && !error ? <Skeleton rows={2} /> : <SellForm {...props} onMade={setMade} />}
    </Dialog>
  );
}

function SellForm({ place, name, onClose, onMade }: Props & { onMade: (id: string) => void }) {
  const { me } = useApp();
  const [price, setPrice] = useState("2");
  const [token, setToken] = useState(network.usdc);
  const [days, setDays] = useState(0);
  const [title, setTitle] = useState(name);
  const [about, setAbout] = useState("");
  const [others, setOthers] = useState<{ name: string; percent: string }[]>([]);
  const { busy, error, run } = useAction();

  const amount = parseAmount(price);
  const split = amount ? splitPrice(amount, others.map((other) => other.percent)) : null;
  const problem = payeeProblem(me?.name ?? "", others.map((other) => other.name));
  const ready = me?.name && split && title.trim() !== "" && !problem;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || !amount || !split) return;
    void run(async () => {
      const people = await Promise.all(others.map((other) => drive.findPerson(other.name)));
      const payees = [...people.map(({ account }, i) => ({ to: account, percent: Number(others[i]!.percent) })), { to: me!.account, percent: split.percent }];
      const sale: NewSale = { price: amount, token, days, payees, listing: { title: title.trim(), about: about.trim() } };
      onMade(await drive.sell(place, sale));
    });
  };
  const change = (at: number, next: Partial<{ name: string; percent: string }>) => setOthers((all) => all.map((other, i) => (i === at ? { ...other, ...next } : other)));
  return (
    <form className="flex flex-col gap-5" onSubmit={submit}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Price"><input className={inputClass} value={price} onChange={(event) => setPrice(event.target.value)} inputMode="decimal" autoFocus /></Field>
        <Field label="In">
          <select className={inputClass} value={token} onChange={(event) => setToken(event.target.value)}>
            <option value={network.usdc}>USDC</option>
            <option value={network.xlm}>XLM</option>
          </select>
        </Field>
      </div>
      <div className="flex flex-col gap-1.5 text-sm"><span className="font-medium">Buyers can open it for</span><Picker label="How long it lasts" value={days} options={DAYS as readonly (readonly [number, string])[]} onPick={setDays} /></div>
      <Field label="Public title"><input className={inputClass} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} /></Field>
      <Field label="Public description" hint="Anyone with the sale link can see the title and description. Change the title to keep the original name private."><textarea className={inputClass} rows={2} value={about} onChange={(event) => setAbout(event.target.value)} maxLength={300} /></Field>
      <p className="bg-ticket p-3 text-sm">So that buyers can get in while you’re offline, any two of the three key services together can open this from now on. With one seller, Meridio’s shop gets access too and sends the files to AI agents that buy them. It’s in the list of people, and you can remove it.</p>
      <div className="flex flex-col gap-2 text-sm">
        <span className="font-medium">Split the money</span>
        {others.map((other, i) => (
          <div key={i} className="flex items-center gap-2">
            <input className={inputClass} value={other.name} onChange={(event) => change(i, { name: event.target.value.trim().toLowerCase() })} placeholder="Their name" aria-label="Name" autoCapitalize="none" />
            <input className={`${inputClass} max-w-20`} value={other.percent} onChange={(event) => change(i, { percent: event.target.value })} inputMode="decimal" aria-label="Percent" />%
            <button type="button" aria-label="Remove" className="p-2 text-muted hover:bg-paper" onClick={() => setOthers((all) => all.filter((_, at) => at !== i))}><X size={16} aria-hidden /></button>
          </div>
        ))}
        <p role="status" className="text-[13px] text-muted">{problem ?? (!amount ? "Enter a positive price such as 2.50." : !split ? "Use up to two decimal places. Keep the total below 100% and give each person at least one token unit." : `You get ${split.percent}% (${formatAmount(split.seller)} ${tokenName(token)}) per sale. Stellar pays everyone together.`)}</p>
        {others.length < 9 && <Button variant="quiet" className="self-start px-2" onClick={() => setOthers((all) => [...all, { name: "", percent: "10" }])}><Plus size={16} aria-hidden />Add someone</Button>}
      </div>
      <ErrorNote error={error} />
      <div className="flex justify-end gap-2"><Button variant="quiet" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={busy} disabled={!ready}>Put up for sale</Button></div>
    </form>
  );
}
