// New passkeys and wallets that sign the way the real ones do, for the tests here and the stories on testnet.
import { ed25519 } from "@noble/curves/ed25519.js";
import { p256 } from "@noble/curves/nist.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { type Bytes, concat, ethereumProof, type Owner, type OwnerKey, passkeyProof, random, sha256, stellarProof, toBase64Url, toHex, utf8, walletMessage, walletOrigin } from "../src/index.ts";

const UNLOCK = "Unlock my Meridio files";
type Signer = OwnerKey & { owner: Owner };

export async function passkey(): Promise<Signer> {
  const secret = p256.utils.randomSecretKey();
  return {
    owner: { tag: "Passkey", values: [p256.getPublicKey(secret, false)] },
    origin: { kind: "Passkey", seed: random(32) },
    secret: random(32),
    async sign(payload) {
      const authenticator = concat(await sha256(utf8("meridioapp.xyz")), Uint8Array.of(0x05, 0, 0, 0, 0));
      const client = utf8(`{"type":"webauthn.get","challenge":"${toBase64Url(payload)}","origin":"https://meridioapp.xyz"}`);
      const der = p256.sign(concat(authenticator, await sha256(client)), secret, { format: "der", lowS: false });
      return passkeyProof(authenticator, client, new Uint8Array(der));
    },
  };
}

export async function metamask(): Promise<Signer> {
  const secret = secp256k1.utils.randomSecretKey();
  const owner: Owner = { tag: "Ethereum", values: [keccak_256(secp256k1.getPublicKey(secret, false).slice(1)).slice(12)] };
  const sign = (text: string): string => {
    const message = utf8(text);
    const digest = keccak_256(concat(utf8(`\x19Ethereum Signed Message:\n${message.length}`), message));
    const [v = 0, ...rs] = secp256k1.sign(digest, secret, { prehash: false, format: "recovered" });
    return `0x${toHex(Uint8Array.from([...rs, v + 27]))}`;
  };
  return {
    owner,
    origin: walletOrigin(owner),
    secret: await sha256(utf8(sign(UNLOCK))),
    sign: async (payload, says) => ethereumProof(says, sign(walletMessage(says, payload))),
  };
}

export async function stellar(): Promise<Signer> {
  const secret = random(32);
  const owner: Owner = { tag: "Stellar", values: [ed25519.getPublicKey(secret)] };
  const sign = async (text: string): Promise<Bytes> => new Uint8Array(ed25519.sign(await sha256(utf8(`Stellar Signed Message:\n${text}`)), secret));
  return {
    owner,
    origin: walletOrigin(owner),
    secret: await sha256(await sign(UNLOCK)),
    sign: async (payload, says) => stellarProof(says, await sign(walletMessage(says, payload))),
  };
}
