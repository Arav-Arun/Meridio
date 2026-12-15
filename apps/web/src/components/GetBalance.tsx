import { Fingerprint } from "lucide-react";
import type { UseAccount } from "../lib/useAccount.ts";

export function GetBalance({ mine: { busy, create, find } }: { mine: UseAccount }) {
  return (
    <>
      <p className="hint">Use a passkey to confirm payments with your fingerprint, face or device PIN.</p>
      <div className="actions">
        <button type="button" className="button" disabled={busy} onClick={create}><Fingerprint size={18}/>{busy ? "Checking…" : "Create passkey"}</button>
        <button type="button" className="button quiet" disabled={busy} onClick={find}>Use existing</button>
      </div>
    </>
  );
}
