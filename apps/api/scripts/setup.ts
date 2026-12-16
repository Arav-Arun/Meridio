// Creates throwaway testnet accounts and keys for the API and the three keepers. Never prints them, and never replaces existing ones.
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { Keypair } from "@stellar/stellar-sdk";

const PAYERS = 6;

async function fundedAccount(): Promise<string> {
  const account = Keypair.random();
  const response = await fetch(`https://friendbot.stellar.org/?addr=${account.publicKey()}`);
  if (!response.ok) throw new Error(`Friendbot refused to fund an account (${response.status}). Try again in a minute.`);
  return account.secret();
}

async function payers(): Promise<string> {
  const secrets: string[] = [];
  while (secrets.length < PAYERS) secrets.push(await fundedAccount());
  return secrets.join(",");
}

type Values = Record<string, () => string | Promise<string>>;

const secret = () => randomBytes(32).toString("hex");
const API: Values = {
  RELAYER_SECRETS: payers,
  DEPLOYER_SECRET: fundedAccount,
  SHOP_KEY: secret,
  KEEPERS: () => "http://localhost:8791,http://localhost:8792,http://localhost:8793",
};
const KEEPERS: Values = { KEEPER_KEYS: () => [secret(), secret(), secret()].join(",") };

async function fill(path: URL, values: Values): Promise<Record<string, string | undefined>> {
  const existing: Record<string, string | undefined> = existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};
  for (const [name, make] of Object.entries(values)) {
    if (existing[name]) {
      console.log(`${name} is already set, so it was kept.`);
      continue;
    }
    existing[name] = await make();
    appendFileSync(path, `\n${name}=${existing[name]}\n`, { mode: 0o600 });
    console.log(`${name} added.`);
  }
  return existing;
}

await fill(new URL("../../keeper/.env", import.meta.url), KEEPERS);
const path = new URL("../.env", import.meta.url);
const existing = await fill(path, API);

// A fresh checkout has its own deployer. Only its public address goes to the browser.
const deployer = Keypair.fromSecret(existing.DEPLOYER_SECRET!).publicKey();
if (existing.VITE_DEPLOYER && existing.VITE_DEPLOYER !== deployer) {
  throw new Error("VITE_DEPLOYER does not match DEPLOYER_SECRET. Check which account created your drive.");
}
if (!existing.VITE_DEPLOYER) appendFileSync(path, `\nVITE_DEPLOYER=${deployer}\n`);
