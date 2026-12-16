import { calibration, mainnet, METADATA_KEYS, Synapse } from "@filoz/synapse-sdk";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Host } from "./copies.ts";

const NETWORKS = { calibration, mainnet };
const UPLOAD_WITHIN_MS = 10 * 60 * 1000;

export interface FilecoinSettings {
  /** The secret key of a wallet that pays for storage and holds nothing else. */
  key: Hex;
  network: keyof typeof NETWORKS;
  /** The storage companies that each keep everything, by their number in Filecoin's registry. */
  providers: string[];
}

/**
 * Rents space from storage companies on Filecoin. Each proves to a contract, every day, that it still has the data.
 * They unpack our archives and serve each block at its IPFS address.
 */
export function filecoin({ key, network, providers }: FilecoinSettings): Host[] {
  const { storage } = Synapse.create({ chain: NETWORKS[network], account: privateKeyToAccount(key), source: "meridio", pieceBatching: false });
  return providers.map((id) => ({
    id,
    async keep({ root, car }) {
      const context = await storage.createContext({ providerId: BigInt(id), metadata: { [METADATA_KEYS.WITH_IPFS_INDEXING]: "" } });
      // Sets aside what this archive will cost, if the wallet hasn't yet.
      const { transaction } = await storage.prepare({ context, pieceSizes: [BigInt(car.length)] });
      await transaction?.execute();
      await context.upload(car, { pieceMetadata: { [METADATA_KEYS.IPFS_ROOT_CID]: root.toString() }, signal: AbortSignal.timeout(UPLOAD_WITHIN_MS) });
    },
  }));
}
