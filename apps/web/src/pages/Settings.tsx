import { formatAmount } from "@meridio/core";
import { ExternalLink } from "lucide-react";
import { type ReactNode, useState } from "react";
import { CopyLink } from "../components/SendLink.tsx";
import { SIGNS_WITH, SignInWays } from "../components/SignInWays.tsx";
import { SendMoneyDialog } from "../components/small-dialogs.tsx";
import { Button, ButtonPair, ErrorNote } from "../components/ui.tsx";
import { drive, network, ownerSigner, useAction, useApp, useLoad } from "../lib/app.tsx";
import { explorer, formatDate } from "../lib/format.ts";
import { saveBlob } from "../lib/save.ts";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line px-5 py-4 last:border-0"><dt className="text-sm text-muted">{label}</dt><dd className="min-w-0 text-sm font-semibold">{children}</dd></div>;
}

export function Settings() {
  const { me, signOut, changed } = useApp();
  const { data, error: balanceError } = useLoad("balance", () => Promise.all([drive.balance(network.usdc), drive.balance(network.xlm)]));
  const { busy, error, run } = useAction();
  const [sending, setSending] = useState(false);
  if (!me) return null;
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <h1>Settings</h1>
      <dl className="surface rounded-xl">
        <Row label="Your name">{me.name}</Row>
        <Row label="Signed in with">{SIGNS_WITH[me.owner]}</Row>
        <Row label="Your Stellar smart account">
          <div className="flex max-w-sm flex-col gap-2">
            <CopyLink url={me.account} label="Stellar account address" />
            <a href={explorer("contract", me.account)} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 text-action underline underline-offset-2">View on Stellar Expert<ExternalLink size={14} aria-hidden /></a>
          </div>
        </Row>
        <Row label="Your money">
          <span className="flex flex-wrap items-center gap-2">
            {balanceError ? <Button onClick={changed}>Retry balance check</Button> : <span className="mr-2">{data ? `${formatAmount(data[0])} USDC, ${formatAmount(data[1])} XLM` : "Checking balance…"}</span>}
            <Button busy={busy} onClick={() => void run(async () => (await drive.topUp(), changed()))}>Add test money</Button>
            {data?.some((amount) => amount > 0n) && <Button onClick={() => setSending(true)}>Send</Button>}
          </span>
        </Row>
        <Row label="This device">
          <Button busy={busy} onClick={() => void run(signOut)}>Sign out of this device</Button>
        </Row>
      </dl>
      <ErrorNote error={error ?? balanceError} />
      <p className="text-sm text-muted">You only need money to buy files, and what you earn by selling arrives here. Meridio pays every network fee. This is Stellar’s test network, so none of it is real.</p>
      <SignInWays account={me.account} />
      <Backup />
      <Devices account={me.account} />
      {sending && data && <SendMoneyDialog has={{ [network.usdc]: data[0], [network.xlm]: data[1] }} onClose={() => setSending(false)} />}
    </div>
  );
}

function Backup() {
  const { busy, error, run } = useAction();
  const [key, setKey] = useState<string>();
  return (
    <section aria-labelledby="backup" className="surface grid gap-4 rounded-xl p-5">
      <h2 id="backup" className="text-xl font-semibold">Keep your own copy</h2>
      <p className="text-sm text-muted">The backup holds everything in My drive, still encrypted. With it and your recovery key, you can open your files even if Meridio is gone. Files that others share with you aren’t in it.</p>
      <ButtonPair>
        <Button busy={busy} onClick={() => void run(async () => saveBlob(await drive.backup(), "meridio-backup.car"))}>Save a backup</Button>
        {!key && <Button onClick={() => setKey(drive.recoveryKey())}>Show recovery key</Button>}
      </ButtonPair>
      {key && (
        <div className="grid gap-2 rounded-xl bg-ticket p-3 text-sm">
          <CopyLink url={key} label="Recovery key" />
          <p>Keep this somewhere safe, away from the backup. Anyone who has it can open your files, and it can’t be changed. Nobody from Meridio will ever ask you for it.</p>
          <Button className="w-fit" onClick={() => setKey(undefined)}>Hide</Button>
        </div>
      )}
      <ErrorNote error={error} />
    </section>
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
            <li key={id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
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
