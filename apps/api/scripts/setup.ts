// Creates throwaway testnet accounts and keys in apps/api/.env. Never prints them, and never replaces existing ones.
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { Keypair } from "@stellar/stellar-sdk";

const PAYERS = 6;
const path = new URL("../.env", import.meta.url);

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

const VALUES: Record<string, () => string | Promise<string>> = {
  RELAYER_SECRETS: payers,
  DEPLOYER_SECRET: fundedAccount,
  KEEPER_KEY: () => randomBytes(32).toString("hex"),
};

const existing = existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};
for (const [name, make] of Object.entries(VALUES)) {
  if (existing[name]) {
    console.log(`${name} is already set, so it was kept.`);
    continue;
  }
  existing[name] = await make();
  appendFileSync(path, `\n${name}=${existing[name]}\n`, { mode: 0o600 });
  console.log(`${name} added.`);
}

// A fresh checkout has its own deployer. Only its public address goes to the browser.
const deployer = Keypair.fromSecret(existing.DEPLOYER_SECRET!).publicKey();
if (existing.VITE_DEPLOYER && existing.VITE_DEPLOYER !== deployer) {
  throw new Error("VITE_DEPLOYER does not match DEPLOYER_SECRET. Check which account created your drive.");
}
if (!existing.VITE_DEPLOYER) appendFileSync(path, `\nVITE_DEPLOYER=${deployer}\n`);
