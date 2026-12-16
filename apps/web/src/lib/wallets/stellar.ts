import { type Bytes, fromBase64, type OwnerSigner, sha256, stellarOwner, stellarProof, walletMessage, walletOrigin } from "@meridio/core";
import { type Connected, Dismissed, UNLOCK, WalletProblem } from "./index.ts";

// The wallet's library is loaded only when someone uses it, so it never slows down the first page.
const library = () => import("@stellar/freighter-api");

/** The Stellar wallet once called Freighter. */
export const STELLAR_WALLET = "Varial";
const DECLINED = -4;

export async function hasStellarWallet(): Promise<boolean> {
  const { isConnected } = await library();
  return (await isConnected()).isConnected;
}

export async function connectStellar(): Promise<Connected> {
  const { requestAccess } = await library();
  const { address, error } = await requestAccess();
  if (error) throw refusal(error);
  const owner = stellarOwner(address);
  const secret = await sha256(await signMessage(address, UNLOCK));
  return { key: { owner, origin: walletOrigin(owner), secret, ...stellarSigner(address) }, saved: { kind: "stellar", address } };
}

export const stellarSigner = (address: string): OwnerSigner => ({
  sign: async (payload, says) => stellarProof(says, await signMessage(address, walletMessage(says, payload))),
});

async function signMessage(address: string, message: string): Promise<Bytes> {
  const { signMessage: ask } = await library();
  const { signedMessage, signerAddress, error } = await ask(message, { address });
  if (error) throw refusal(error);
  if (!signedMessage) throw new Dismissed();
  if (signerAddress !== address) throw new WalletProblem(`Switch ${STELLAR_WALLET} to the account you signed in with, and try again.`);
  return typeof signedMessage === "string" ? fromBase64(signedMessage) : new Uint8Array(signedMessage);
}

const refusal = ({ code, message }: { code: number; message: string }) => (code === DECLINED ? new Dismissed() : new WalletProblem(message));
