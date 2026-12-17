import type { ShareTerms } from "@meridio/core";
import { ArrowUpRight, Check, CircleCheck, Copy } from "lucide-react";
import { useState } from "react";
import { explorer } from "../lib/format.ts";
import { ROLE } from "../lib/words.ts";

type Props = {
  name: string;
  role: ShareTerms["role"];
  /** A purchase can be confirmed before the indexer returns its exact end time. */
  until: number | null | undefined;
  duration?: string;
  paid?: string;
  transactions: { recipient: string; tx: string }[];
};

const date = new Intl.DateTimeFormat(undefined, {
  day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
});

export function AccessReceipt({ name, role, until, duration, paid, transactions }: Props) {
  return (
    <section aria-label="Transaction receipt" className="min-w-0 border border-ink bg-card text-sm [overflow-wrap:anywhere]">
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-private-soft px-4 py-3 text-private">
        <span className="inline-flex items-center gap-2 font-semibold"><CircleCheck size={17} aria-hidden />{paid ? "Payment confirmed" : "Access granted"}</span>
        <span className="text-xs font-medium">Stellar testnet</span>
      </div>
      <div className="px-4 py-4">
        <h3 className="text-lg font-semibold tracking-tight">{name}</h3>
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-muted [&_dd]:text-right [&_dd]:font-medium [&_dd]:text-ink">
          {paid && <><dt>Paid</dt><dd>{paid}</dd></>}
          <dt>Permission</dt><dd>{ROLE[role]}</dd>
          <dt>Access ends</dt>
          <dd>{until === null ? "No end date" : until === undefined ? duration : <time dateTime={new Date(until * 1000).toISOString()}>{date.format(until * 1000)}</time>}</dd>
        </dl>
      </div>
      {transactions.map(({ tx, recipient }) => (
        <div key={tx} className="border-t border-dashed border-ink/30 px-4 py-3">
          <div className="mb-2 flex justify-between gap-4">
            <span className="text-muted">{paid ? "Seller" : "Shared with"}</span>
            <strong className="text-right font-medium">{recipient}</strong>
          </div>
          <TransactionHash tx={tx} />
        </div>
      ))}
    </section>
  );
}

function TransactionHash({ tx }: { tx: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  return (
    <>
      <div className="flex items-center gap-2 bg-paper px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="mb-1 text-xs text-muted">Transaction hash</p>
          <code className="block select-all break-all text-xs leading-5">{tx}</code>
        </div>
        <button type="button" aria-label={state === "copied" ? "Hash copied" : "Copy transaction hash"} title="Copy transaction hash"
          className="grid size-10 shrink-0 place-items-center text-action hover:bg-action-soft"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(tx);
              setState("copied");
            } catch {
              setState("manual");
            }
          }}>
          {state === "copied" ? <Check size={17} aria-hidden /> : <Copy size={17} aria-hidden />}
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span role="status" className="text-xs text-muted">{state === "copied" ? "Hash copied" : state === "manual" ? "Select the hash to copy it." : ""}</span>
        <a href={explorer("tx", tx)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 font-semibold text-action hover:underline">
          View on Stellar <ArrowUpRight size={16} aria-hidden />
        </a>
      </div>
    </>
  );
}
