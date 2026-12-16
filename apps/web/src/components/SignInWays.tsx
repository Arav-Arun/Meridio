import { type Owner, type OwnerInfo, shortAddress } from "@meridio/core";
import { Fingerprint, Wallet } from "lucide-react";
import { useState } from "react";
import { drive, ownerSigner, useAction, useApp, useLoad } from "../lib/app.tsx";
import type { Connected } from "../lib/wallets/index.ts";
import { canUsePasskeys, createPasskey } from "../lib/wallets/passkey.ts";
import { FormDialog } from "./small-dialogs.tsx";
import { Button, ButtonPair, ErrorNote } from "./ui.tsx";
import { WalletDialog } from "./WalletDialog.tsx";

export const SIGNS_WITH: Record<Owner["tag"], string> = { Passkey: "A passkey", Ethereum: "An Ethereum wallet", Stellar: "A Stellar wallet" };

/** Every passkey and wallet that opens this account. */
export function SignInWays({ account }: { account: string }) {
  const { changed } = useApp();
  const { data, error } = useLoad(`owners:${account}`, drive.owners);
  const connecting = useAction();
  const [choosing, setChoosing] = useState(false);
  const [adding, setAdding] = useState<Connected>();
  const [removing, setRemoving] = useState<OwnerInfo>();
  const connect = (start: () => Promise<Connected>) => {
    setChoosing(false);
    void connecting.run(async () => setAdding(await start()));
  };
  return (
    <section aria-labelledby="ways" className="surface grid gap-4 rounded-xl p-5">
      <h2 id="ways" className="text-xl font-semibold">Ways to sign in</h2>
      <p className="text-sm text-muted">Any of these opens your drive. Link a second one, so that losing a phone or a wallet doesn’t lock you out.</p>
      {error ? <Button className="w-fit" onClick={changed}>Retry</Button> : data ? (
        <ul className="divide-y divide-line">
          {data.map((way) => (
            <li key={way.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <span className="flex min-w-0 items-center gap-3">
                {way.address ? <Wallet size={19} className="shrink-0 text-muted" aria-hidden /> : <Fingerprint size={19} className="shrink-0 text-muted" aria-hidden />}
                <span className="grid gap-1"><strong className="font-semibold">{SIGNS_WITH[way.owner.tag]}</strong><span className="text-sm text-muted">{way.address ? shortAddress(way.address) : `Key ending in ${way.id.slice(-6)}`}</span></span>
              </span>
              {data.length > 1 && <Button onClick={() => setRemoving(way)}>Remove</Button>}
            </li>
          ))}
        </ul>
      ) : <p role="status" className="text-sm text-muted">Checking on Stellar…</p>}
      <ButtonPair>
        <Button busy={connecting.busy} onClick={() => setChoosing(true)}>Link a wallet</Button>
        {canUsePasskeys() && <Button disabled={connecting.busy} onClick={() => connect(createPasskey)}>Add a passkey</Button>}
      </ButtonPair>
      <ErrorNote error={connecting.error ?? error} />
      {choosing && <WalletDialog onPick={connect} onClose={() => setChoosing(false)} />}
      {adding && (
        <FormDialog title={`Link ${adding.saved.kind === "passkey" ? "this passkey" : "this wallet"}?`} action="Link it" onSubmit={async () => drive.linkOwner(await ownerSigner(), adding.key)} onClose={() => setAdding(undefined)}>
          <p className="text-sm text-muted">It will open your files and fully control this account, including its money. Only link what you trust. Stellar is public, so anyone can see that the two belong together.</p>
          <p className="text-sm text-muted">You’ll confirm twice: with the new one, then with the one you signed in with.</p>
        </FormDialog>
      )}
      {removing && (
        <FormDialog title="Remove this way to sign in?" action="Remove" danger onSubmit={async () => drive.removeOwner(await ownerSigner(), removing)} onClose={() => setRemoving(undefined)}>
          <p className="text-sm text-muted">{SIGNS_WITH[removing.owner.tag]}{removing.address && ` (${shortAddress(removing.address)})`} won’t open this account any more, and your other devices are signed out. Whoever has it can still read what they already saved.</p>
        </FormDialog>
      )}
    </section>
  );
}
