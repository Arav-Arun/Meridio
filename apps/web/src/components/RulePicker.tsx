import { formatAmount, isAddress, parseAmount, type Rule } from "@meridio/core";
import { type FormEvent, useState } from "react";
import { drive, network, useAction } from "../lib/app.tsx";
import { Button, ErrorNote, Field, inputClass, Picker } from "./ui.tsx";

const KINDS = [["Closed", "Invited people"], ["Holds", "Token holders"], ["Asks", "A contract decides"]] as const;

/** Lets in people nobody named: whoever holds a token, or whoever another Stellar contract approves. */
export function RulePicker({ id, rule }: { id: string; rule: Rule }) {
  const [kind, setKind] = useState(rule.tag);
  const [token, setToken] = useState(rule.tag === "Holds" ? rule.values[0] : network.usdc);
  const [least, setLeast] = useState(rule.tag === "Holds" ? formatAmount(rule.values[1]) : "1");
  const [contract, setContract] = useState(rule.tag === "Asks" ? rule.values[0] : "");
  const { busy, error, run } = useAction();

  const amount = parseAmount(least);
  const next: Rule | undefined =
    kind === "Closed" ? { tag: "Closed", values: undefined }
    : kind === "Holds" ? (amount && isAddress(token) ? { tag: "Holds", values: [token, amount] } : undefined)
    : isAddress(contract) ? { tag: "Asks", values: [contract] }
    : undefined;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (next) void run(() => drive.setRule(id, next));
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 pt-4">
      <span className="text-sm font-medium">Who else may open it</span>
      <Picker label="Who may open it" value={kind} options={KINDS} onPick={setKind} />
      {kind === "Holds" && (
        <div className="grid grid-cols-[1fr_2fr] gap-2">
          <Field label="At least"><input className={inputClass} value={least} onChange={(event) => setLeast(event.target.value)} inputMode="decimal" /></Field>
          <Field label="Token contract"><input className={inputClass} value={token} onChange={(event) => setToken(event.target.value.trim())} spellCheck={false} /></Field>
        </div>
      )}
      {kind === "Asks" && (
        <Field label="Contract" hint="It must answer allows(folder, who) with true or false.">
          <input className={inputClass} value={contract} onChange={(event) => setContract(event.target.value.trim())} placeholder="C…" spellCheck={false} />
        </Field>
      )}
      {kind !== "Closed" && <p className="text-[13px] text-muted">Nobody will be there to hand out the key, so any two of the three key services together can open this folder. Stellar still decides who they give it to.</p>}
      <ErrorNote error={error} />
      {(kind !== rule.tag || kind !== "Closed") && <Button type="submit" className="self-end" busy={busy} disabled={!next}>Save rule</Button>}
    </form>
  );
}
