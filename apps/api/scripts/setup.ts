// Creates throwaway testnet accounts and keys in apps/api/.env. Never prints them, and never replaces existing ones.
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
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

const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
for (const [name, make] of Object.entries(VALUES)) {
  if (new RegExp(`^${name}=.`, "m").test(existing)) {
    console.log(`${name} is already set, so it was kept.`);
    continue;
  }
  appendFileSync(path, `${name}=${await make()}\n`, { mode: 0o600 });
  console.log(`${name} added.`);
}
