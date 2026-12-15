import { ArrowUpRight, KeyRound, LockKeyhole, ScanLine } from "lucide-react";
import { contractUrl } from "../lib/meridio.ts";
import { Dialog } from "./Dialog.tsx";

export function HowItWorks({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="How file sharing works" onClose={onClose}>
      <div className="guide">
        <section>
          <LockKeyhole />
          <h3>Choose your files</h3>
          <p>Your device encrypts them before uploading. By default, one person can open the transfer within 24 hours. You can change these settings before you send.</p>
        </section>
        <section>
          <KeyRound />
          <h3>Share the link or QR code</h3>
          <p>It carries half the key. Meridio releases the other half after Stellar confirms access. Anyone with the link can see file names and your note, so share it privately.</p>
        </section>
        <section>
          <ScanLine />
          <h3>Receive on another device</h3>
          <p>Open Receive on the destination screen. Scan its code with your phone and choose the files to send.</p>
        </section>
        <details>
          <summary>What’s public on Stellar?</summary>
          <p>Access rules, file fingerprints, opens and payments are public. Files stay off-chain. Meridio stores encrypted files and a key half, and sees your IP address. A sale also makes the second half public, but the buyer still needs the link. Only buy from someone you trust. Meridio can’t verify the contents.</p>
        </details>
        <details>
          <summary>Can I revoke access?</summary>
          <p>Use Activity in the browser you sent from to stop new opens. Expiry and cancellation can’t remove copies someone has already saved.</p>
        </details>
        <a href={contractUrl} target="_blank" rel="noreferrer">View contract on Stellar Testnet <ArrowUpRight size={16} /></a>
      </div>
    </Dialog>
  );
}
