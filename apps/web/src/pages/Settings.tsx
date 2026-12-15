import { formatAmount } from "@meridio/core";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { CopyLink } from "../components/ShareDialog.tsx";
import { Button, ErrorNote } from "../components/ui.tsx";
import { drive, network, useAction, useApp, useLoad } from "../lib/app.tsx";
import { explorer } from "../lib/format.ts";

const SIGNS_WITH = { Passkey: "A passkey", Ethereum: "An Ethereum wallet", Stellar: "A Stellar wallet" };

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line px-5 py-4 last:border-0"><dt className="text-sm text-muted">{label}</dt><dd className="min-w-0 text-sm font-semibold">{children}</dd></div>;
}

export function Settings() {
  const { me, signOut, changed } = useApp();
  const { data, error: balanceError } = useLoad("balance", () => Promise.all([drive.balance(network.usdc), drive.balance(network.xlm)]));
  const { busy, error, run } = useAction();
  if (!me) return null;
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <h1>Settings</h1>
      <dl className="surface rounded-xl">
        <Row label="Your name">{me.name}</Row>
        <Row label="You sign in with">{SIGNS_WITH[me.owner]}</Row>
        <Row label="Your Stellar smart account">
          <div className="flex max-w-sm flex-col gap-2">
            <CopyLink url={me.account} label="Stellar account address" />
            <a href={explorer("contract", me.account)} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 text-action underline underline-offset-2">View on Stellar Expert<ExternalLink size={14} aria-hidden /></a>
          </div>
        </Row>
        <Row label="Your money">
          <span className="flex flex-wrap items-center gap-4">
            {balanceError ? <Button onClick={changed}>Retry balance check</Button> : data ? `${formatAmount(data[0])} USDC, ${formatAmount(data[1])} XLM` : "Checking balance…"}
            <Button busy={busy} onClick={() => void run(async () => (await drive.topUp(), changed()))}>Add test money</Button>
          </span>
        </Row>
        <Row label="This device">
          <Button busy={busy} onClick={() => void run(signOut)}>Sign out of this device</Button>
        </Row>
      </dl>
      <ErrorNote error={error ?? balanceError} />
      <p className="text-sm text-muted">You only need money to buy files. Meridio pays every network fee. This is Stellar’s test network, so none of it is real.</p>
    </div>
  );
}
