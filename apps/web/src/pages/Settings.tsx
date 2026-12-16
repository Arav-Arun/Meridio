import { formatAmount } from "@meridio/core";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { CopyLink } from "../components/SendLink.tsx";
import { Button, ErrorNote } from "../components/ui.tsx";
import { drive, network, ownerSigner, useAction, useApp, useLoad } from "../lib/app.tsx";
import { explorer, formatDate } from "../lib/format.ts";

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
      <Devices account={me.account} />
    </div>
  );
}

function Devices({ account }: { account: string }) {
  const { changed } = useApp();
  const { data, error } = useLoad(`devices:${account}`, drive.devices);
  const action = useAction();
  return (
    <section aria-labelledby="devices" className="surface grid gap-4 rounded-xl p-5">
      <h2 id="devices" className="text-xl font-semibold">Device keys</h2>
      <p className="text-sm text-muted">Revoke a device to stop it signing drive actions. Revocation cannot erase files or keys the device already saved. Eight devices can be signed in at once. After that, a new one replaces the one that would end first.</p>
      {error ? <Button className="w-fit" onClick={changed}>Retry device list</Button> : data ? (
        <ul className="divide-y divide-line">
          {data.map(({ id, until, current }) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="grid gap-1">
                <span className="font-semibold">{current ? "This device" : `Device ${id.slice(0, 8)}`}</span>
                <span className="text-sm text-muted">Expires {formatDate(until)}</span>
              </div>
              {!current && <Button disabled={action.busy} onClick={() => void action.run(async () => drive.revokeDevice(await ownerSigner(), id))}>Revoke device</Button>}
            </li>
          ))}
          {data.length === 0 && <li className="py-3 text-sm text-muted">No active device keys.</li>}
        </ul>
      ) : <p role="status" className="text-sm text-muted">Checking device keys on Stellar…</p>}
      <ErrorNote error={action.error ?? error} />
    </section>
  );
}
