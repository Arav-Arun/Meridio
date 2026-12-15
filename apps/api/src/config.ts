import { resolve } from "node:path";
import { fromHex, testnet } from "@meridio/core";

const { env } = process;

function required(name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Missing ${name}. Run "pnpm --filter @meridio/api setup" first.`);
  return value;
}

export const config = {
  port: Number(env.PORT ?? 8788),
  dataDir: resolve(env.DATA_DIR ?? ".data"),
  rpcUrl: env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org",
  network: testnet,
  /** Accounts that pay network fees. Each can have one transaction in flight, so several work side by side. */
  relayerSecrets: required("RELAYER_SECRETS").split(","),
  /** Passkey accounts get their addresses from this key. Changing it would lose track of every account. */
  deployerSecret: required("DEPLOYER_SECRET"),
  /** Encrypts Half B on disk. */
  keeperKey: fromHex(required("KEEPER_KEY"), 32),
  /** The header your proxy puts the visitor's address in. Leave empty when nothing sits in front of this server. */
  ipHeader: env.IP_HEADER ?? "",
  /** The website allowed to call this server from a browser. Leave empty when both share one address. */
  webOrigin: env.WEB_ORIGIN ?? "",
};
