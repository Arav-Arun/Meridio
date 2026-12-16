import { type Bytes, fromBase64Url, type OwnerSigner, passkeyProof, random, toBase64Url, utf8 } from "@meridio/core";
import { type Connected, WalletProblem } from "./index.ts";

const P256_POINT = 65;
const ES256 = -7;
/** Passkeys turn this into a secret of their own that never changes. All of a person's encryption keys come from it. */
const PRF = { prf: { eval: { first: utf8("Meridio files v1") } } };

export const canUsePasskeys = (): boolean => typeof PublicKeyCredential !== "undefined" && isSecureContext;

/** Only remembers that a passkey was used in this browser, so that coming back is one tap. */
const USED = "meridio-passkey";
export const hasPasskeyHere = (): boolean => localStorage.getItem(USED) !== null;

export async function createPasskey(): Promise<Connected> {
  // The passkey carries this number with it, so another device that syncs the passkey can find the account.
  const seed = random(32);
  const made = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "Meridio" },
      user: { id: seed, name: "Meridio", displayName: "Meridio" },
      challenge: random(32),
      pubKeyCredParams: [{ type: "public-key", alg: ES256 }],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      extensions: PRF,
    },
  })) as PublicKeyCredential;
  const point = (made.response as AuthenticatorAttestationResponse).getPublicKey();
  if (!point) throw new WalletProblem("This device makes a kind of passkey that Stellar can’t check. Connect a wallet instead.");
  const credential = toBase64Url(new Uint8Array(made.rawId));
  // Some devices only give the secret when the passkey is used, so this can ask a second time.
  const secret = secretOf(made) ?? secretOf(await ask(random(32), credential));
  if (!secret) throw noSecret();
  localStorage.setItem(USED, "yes");
  const owner = { tag: "Passkey" as const, values: [new Uint8Array(point).slice(-P256_POINT)] as const };
  return { key: { owner, origin: { kind: owner.tag, seed }, secret, ...passkeySigner(credential) }, saved: { kind: "passkey", credential } };
}

/** Finds an account made earlier, here or on another device that shares the same passkeys. */
export async function findPasskey(): Promise<Connected> {
  const chosen = await ask(random(32));
  const seed = (chosen.response as AuthenticatorAssertionResponse).userHandle;
  const secret = secretOf(chosen);
  if (!seed || !secret) throw noSecret();
  const credential = toBase64Url(new Uint8Array(chosen.rawId));
  localStorage.setItem(USED, "yes");
  return { key: { origin: { kind: "Passkey", seed: new Uint8Array(seed) }, secret, ...passkeySigner(credential) }, saved: { kind: "passkey", credential } };
}

export const passkeySigner = (credential: string): OwnerSigner => ({
  sign: async (payload) => {
    const { authenticatorData, clientDataJSON, signature } = (await ask(payload, credential)).response as AuthenticatorAssertionResponse;
    return passkeyProof(new Uint8Array(authenticatorData), new Uint8Array(clientDataJSON), new Uint8Array(signature));
  },
});

async function ask(challenge: Bytes, credential?: string): Promise<PublicKeyCredential> {
  const allowCredentials = credential ? [{ type: "public-key" as const, id: fromBase64Url(credential) }] : [];
  return (await navigator.credentials.get({
    publicKey: { challenge, allowCredentials, userVerification: "required", extensions: PRF },
  })) as PublicKeyCredential;
}

function secretOf(answer: PublicKeyCredential): Bytes | undefined {
  const first = answer.getClientExtensionResults().prf?.results?.first;
  return first && new Uint8Array(first instanceof ArrayBuffer ? first : (first as Uint8Array<ArrayBuffer>));
}

const noSecret = () => new WalletProblem("This passkey can’t unlock encrypted files. Use one saved in iCloud Keychain, Google Password Manager or a security key, or connect a wallet.");
