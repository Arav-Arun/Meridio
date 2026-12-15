import { type Account, type Bytes, fromBase64Url, type Payer, passkeySignature, random, toBase64Url } from "@meridio/core";
import { createStore, get, set } from "idb-keyval";
import { meridio } from "./meridio.ts";

/** Which account this browser uses. The passkey itself stays in the device's own password manager. */
interface Saved {
  salt: string;
  passkey: string;
  address: string;
}

const accounts = createStore("meridio-account", "account");
const P256_POINT = 65;
const ES256 = -7;

export interface MyAccount extends Account {
  salt: Bytes;
  payer: Payer;
}

/** The person closed the passkey prompt, or the device has no matching passkey. */
export const wasDismissed = (error: unknown): boolean => error instanceof DOMException && error.name === "NotAllowedError";

export const canUsePasskeys = (): boolean => typeof PublicKeyCredential !== "undefined" && isSecureContext;

export async function savedAccount(): Promise<MyAccount | undefined> {
  const saved = await get<Saved>("mine", accounts);
  return saved && load(saved);
}

/** Makes a passkey, then an account on Stellar that only this passkey controls. */
export async function createAccount(): Promise<MyAccount> {
  // The passkey carries the account's number with it, so another device that syncs the passkey can find the account.
  const salt = random(32);
  const made = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "Meridio" },
      user: { id: salt, name: "Meridio balance", displayName: "Meridio balance" },
      challenge: random(32),
      pubKeyCredParams: [{ type: "public-key", alg: ES256 }],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    },
  })) as PublicKeyCredential;
  const key = (made.response as AuthenticatorAttestationResponse).getPublicKey();
  if (!key) throw new DOMException("This passkey type isn't supported", "NotSupportedError");
  const { address } = await meridio.createAccount(salt, new Uint8Array(key).slice(-P256_POINT));
  return keep({ salt: toBase64Url(salt), passkey: toBase64Url(new Uint8Array(made.rawId)), address });
}

/** Finds an account made earlier, here or on another device that shares the same passkeys. */
export async function findAccount(): Promise<MyAccount> {
  const chosen = (await navigator.credentials.get({
    publicKey: { challenge: random(32), userVerification: "required" },
  })) as PublicKeyCredential;
  const salt = (chosen.response as AuthenticatorAssertionResponse).userHandle;
  if (!salt) throw new DOMException("That passkey has no account", "NotAllowedError");
  const { address } = await meridio.account(new Uint8Array(salt));
  return keep({ salt: toBase64Url(new Uint8Array(salt)), passkey: toBase64Url(new Uint8Array(chosen.rawId)), address });
}

async function keep(saved: Saved): Promise<MyAccount> {
  await set("mine", saved, accounts);
  return load(saved);
}

async function load(saved: Saved): Promise<MyAccount> {
  const salt = fromBase64Url(saved.salt);
  return { salt, payer: { address: saved.address, sign: (payload) => sign(saved.passkey, payload) }, ...(await meridio.account(salt)) };
}

async function sign(passkey: string, challenge: Bytes): Promise<Bytes> {
  const answer = (await navigator.credentials.get({
    publicKey: { challenge, allowCredentials: [{ type: "public-key", id: fromBase64Url(passkey) }], userVerification: "required" },
  })) as PublicKeyCredential;
  const { authenticatorData, clientDataJSON, signature } = answer.response as AuthenticatorAssertionResponse;
  return passkeySignature(new Uint8Array(authenticatorData), new Uint8Array(clientDataJSON), new Uint8Array(signature));
}
