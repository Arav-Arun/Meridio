import { ArrowUpRight, Wallet } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { connectEthereum, type EthereumWallet, ethereumWallets, METAMASK } from "../lib/wallets/ethereum.ts";
import type { Connected } from "../lib/wallets/index.ts";
import { connectStellar, hasStellarWallet, STELLAR_WALLET } from "../lib/wallets/stellar.ts";
import { Dialog } from "./ui.tsx";

const ROW = "flex w-full items-center gap-3.5 rounded-xl border border-line px-4 py-3 text-left hover:border-action hover:bg-action-soft";
const DETECTED = "In this browser";

/** Every wallet this browser has, and where to get the two most people use. */
export function WalletDialog({ onPick, onClose }: { onPick: (connect: () => Promise<Connected>) => void; onClose: () => void }) {
  const [ethereum, setEthereum] = useState<EthereumWallet[]>([]);
  const [stellar, setStellar] = useState(false);
  useEffect(() => {
    void ethereumWallets().then(setEthereum);
    hasStellarWallet().then(setStellar, () => undefined);
  }, []);
  return (
    <Dialog title="Connect a wallet" onClose={onClose}>
      <ul className="grid gap-2">
        {ethereum.map((wallet) => (
          <Choice key={wallet.info.rdns} icon={<img src={wallet.info.icon} alt="" className="size-7 rounded-md" />} name={wallet.info.name} about={DETECTED} onPick={() => onPick(() => connectEthereum(wallet))} />
        ))}
        {!ethereum.some((wallet) => wallet.info.rdns === METAMASK) && <Missing name="MetaMask" href="https://metamask.com/download" />}
        {stellar ? <Choice icon={<StellarIcon />} name={STELLAR_WALLET} about={DETECTED} onPick={() => onPick(connectStellar)} /> : <Missing name={STELLAR_WALLET} href="https://varialwallet.com/" />}
      </ul>
      <p className="text-sm text-muted">Any of these can own your Stellar account. You only sign messages, so there’s no network to switch and nothing to pay.</p>
    </Dialog>
  );
}

const StellarIcon = () => <img src="/logos/stellar.svg" alt="" className="size-7" />;

function Choice({ icon, name, about, onPick }: { icon: ReactNode; name: string; about: string; onPick: () => void }) {
  return <li><button type="button" onClick={onPick} className={ROW}>{icon}<span><strong className="block font-semibold">{name}</strong><span className="text-sm text-muted">{about}</span></span></button></li>;
}

function Missing({ name, href }: { name: string; href: string }) {
  return (
    <li>
      <a href={href} target="_blank" rel="noreferrer noopener" className={ROW}>
        <Wallet size={26} className="text-muted" aria-hidden />
        <span className="flex-1"><strong className="block font-semibold">{name}</strong><span className="text-sm text-muted">Get it</span></span>
        <ArrowUpRight size={17} className="text-muted" aria-hidden />
      </a>
    </li>
  );
}
