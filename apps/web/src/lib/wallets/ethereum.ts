import { type Bytes, ethereumProof, fromHex, type OwnerSigner, sha256, toHex, utf8, walletMessage, walletOrigin } from "@meridio/core";
import { type Connected, Dismissed, type Saved, UNLOCK, WalletProblem } from "./index.ts";

interface Provider {
  request(call: { method: string; params?: unknown[] }): Promise<unknown>;
}

/** A browser wallet that announced itself, the way EIP-6963 describes. */
export interface EthereumWallet {
  info: { name: string; icon: string; rdns: string };
  provider: Provider;
}

export const METAMASK = "io.metamask";
const REJECTED = 4001;
const ANNOUNCE_TIME = 250;

/** Asks every Ethereum wallet in this browser to say hello. MetaMask comes first. */
export async function ethereumWallets(): Promise<EthereumWallet[]> {
  const found = new Map<string, EthereumWallet>();
  const hear = (event: Event) => {
    const wallet = (event as CustomEvent<EthereumWallet>).detail;
    found.set(wallet.info.rdns, wallet);
  };
  addEventListener("eip6963:announceProvider", hear);
  dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((resolve) => setTimeout(resolve, ANNOUNCE_TIME));
  removeEventListener("eip6963:announceProvider", hear);
  return [...found.values()].sort((a, b) => Number(b.info.rdns === METAMASK) - Number(a.info.rdns === METAMASK));
}

export async function connectEthereum({ info, provider }: EthereumWallet): Promise<Connected> {
  const [address] = (await ask(provider, "eth_requestAccounts")) as string[];
  if (!address) throw new Dismissed();
  const unlock = () => personalSign(provider, address, UNLOCK);
  const signature = await unlock();
  // MetaMask always signs the same text the same way. Others might not, and then their files could never be opened again.
  if (info.rdns !== METAMASK && (await unlock()) !== signature) {
    throw new WalletProblem(`${info.name} signs differently each time, so it can’t unlock files. Use a passkey or another wallet.`);
  }
  const owner = { tag: "Ethereum" as const, values: [fromHex(address.slice(2).toLowerCase(), 20)] as const };
  const saved = { kind: "ethereum" as const, owner: address, wallet: info.rdns, name: info.name };
  const secret = await sha256(fromHex(signature.slice(2).toLowerCase(), 65));
  return { key: { owner, origin: walletOrigin(owner), secret, ...ethereumSigner(saved) }, saved };
}

export const ethereumSigner = ({ owner, wallet, name }: Extract<Saved, { kind: "ethereum" }>): OwnerSigner => ({
  async sign(payload: Bytes, says: string) {
    const provider = (await ethereumWallets()).find((w) => w.info.rdns === wallet)?.provider;
    if (!provider) throw new WalletProblem(`${name} isn’t available in this browser. Turn it on and reload the page.`);
    // Asking again is silent unless the wallet is locked or was disconnected.
    const accounts = (await ask(provider, "eth_requestAccounts")) as string[];
    if (!accounts.some((a) => a.toLowerCase() === owner.toLowerCase())) {
      throw new WalletProblem(`Switch ${name} to ${owner.slice(0, 6)}…${owner.slice(-4)}, the account you signed in with, and try again.`);
    }
    return ethereumProof(says, await personalSign(provider, owner, walletMessage(says, payload)));
  },
});

const personalSign = async (provider: Provider, address: string, message: string): Promise<string> =>
  (await ask(provider, "personal_sign", [`0x${toHex(utf8(message))}`, address])) as string;

async function ask(provider: Provider, method: string, params?: unknown[]): Promise<unknown> {
  try {
    return await provider.request({ method, ...(params && { params }) });
  } catch (error) {
    const { code, message } = error as { code?: number; message?: string };
    if (code === REJECTED) throw new Dismissed();
    throw new WalletProblem(message ?? "Your wallet didn’t answer. Open it and try again.");
  }
}
