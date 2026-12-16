import { fromHex, type Network, testnet } from "@meridio/core";
import { Keeper } from "./keeper.ts";

type Environment = Record<string, string | undefined>;

/** Give each keeper its own secret, and ideally its own Stellar server, so that nobody can fool two at once. */
export function keeperFrom(env: Environment, secret = env.KEEPER_KEY): Keeper {
  if (!secret) throw new Error('Missing KEEPER_KEY. Run "pnpm run setup" first.');
  const network: Network = { ...testnet, rpcUrl: env.STELLAR_RPC_URL || testnet.rpcUrl };
  return new Keeper(network, fromHex(secret, 32));
}
