import { resolve } from "node:path";
import { fromHex, testnet } from "@meridio/core";

const { env } = process;

function required(name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Missing ${name}. Run "pnpm run setup" first.`);
  return value;
}

const port = Number(env.PORT ?? 8788);

export const config = {
  port,
  /** Where the outside world reaches this server. Programs that buy a file are sent here for it. */
  publicUrl: env.PUBLIC_URL ?? `http://localhost:${port}`,
  dataDir: resolve(env.DATA_DIR ?? ".data"),
  network: { ...testnet, deployer: env.VITE_DEPLOYER || testnet.deployer, rpcUrl: env.STELLAR_RPC_URL ?? testnet.rpcUrl },
  /** Accounts that pay network fees. Each can have one transaction in flight, so several work side by side. */
  payerSecrets: required("RELAYER_SECRETS").split(","),
  /** Account addresses are worked out from this key. Changing it would lose track of every account. */
  deployerSecret: required("DEPLOYER_SECRET"),
  /** Every Half B comes from this secret. Losing it would lock everyone but the owners out. */
  keeperKey: fromHex(required("KEEPER_KEY"), 32),
  /** Whether our IPFS node joins the public network and announces what it keeps. */
  ipfsNetwork: env.IPFS_NETWORK !== "off",
  /** The header your proxy puts the visitor's address in. Leave empty when nothing sits in front of this server. */
  ipHeader: env.IP_HEADER ?? "",
  /** The websites allowed to call this server from a browser. Leave empty when both share one address. */
  webOrigins: (env.WEB_ORIGINS ?? "").split(",").map((origin) => origin.trim()).filter(Boolean),
};
