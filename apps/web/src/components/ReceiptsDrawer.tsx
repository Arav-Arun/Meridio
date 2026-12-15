import type { Receipt } from "@meridio/core";
import { Check, ExternalLink, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useApp } from "../lib/app.tsx";
import { explorer, formatAgo } from "../lib/format.ts";

/** What each action on this device did, with links to check it on Stellar and IPFS. */
export function ReceiptsDrawer({ onClose }: { onClose: () => void }) {
  const { receipts } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(event) => event.target === ref.current && onClose()} aria-label="Activity"
      className="mt-0 mr-0 ml-auto h-dvh max-h-dvh w-full max-w-md border-l border-line bg-card p-0 text-ink">
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-2xl font-semibold tracking-tight">Activity</h2>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-muted hover:bg-ink/5" aria-label="Close"><X size={18} aria-hidden /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {receipts.length === 0 && <p className="text-sm text-muted">Nothing yet. Everything you do shows up here, with a link to check it on Stellar. Meridio pays every network fee.</p>}
          <ol className="flex flex-col divide-y divide-line">{receipts.map((receipt) => <li key={receipt.id} className="py-4 first:pt-0"><ReceiptView receipt={receipt} /></li>)}</ol>
        </div>
      </div>
    </dialog>
  );
}

function ReceiptView({ receipt: { action, startedAt, steps, state } }: { receipt: Receipt }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex min-w-0 items-center gap-2 font-semibold">
          {state === "working" && <LoaderCircle size={15} className="shrink-0 animate-spin" aria-label="Working" />}
          {state === "failed" && <TriangleAlert size={15} className="shrink-0 text-danger" aria-label="Failed" />}
          <span className="truncate">{action}</span>
        </h3>
        <span className="shrink-0 text-xs text-muted">{formatAgo(startedAt)}</span>
      </div>
      <ul className="flex flex-col gap-1.5 text-sm text-muted">
        {steps.map(({ label, tx, cid }, i) => (
          <li key={i} className="flex items-center gap-2">
            <Check size={14} className="shrink-0 text-private" aria-hidden />
            <span className="min-w-0 flex-1">{label}</span>
            {tx && <a href={explorer("tx", tx)} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-action underline underline-offset-2">Stellar<ExternalLink size={12} aria-hidden /></a>}
            {cid && <span title={cid} className="text-xs">{cid.slice(0, 6)}…{cid.slice(-4)}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
