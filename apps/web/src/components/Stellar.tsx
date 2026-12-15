import { ArrowUpRight } from "lucide-react";
import { contractUrl, txUrl } from "../lib/meridio.ts";

// Stellar logo pack — https://stellar.org/brand-resources
export function Stellar() {
  return <img className="stellar" src="/stellar.png" alt="Stellar" width="76" height="19" />;
}

export function Network({ href = contractUrl }: { href?: string }) {
  return <a className="network" href={href} target="_blank" rel="noreferrer">
    <Stellar /><span>Testnet</span><ArrowUpRight size={15} />
  </a>;
}

export function Proof({ tx }: { tx: string }) {
  return <a className="proof" href={txUrl(tx)} target="_blank" rel="noreferrer">
    View transaction on <Stellar /><ArrowUpRight size={15} />
  </a>;
}
