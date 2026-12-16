export interface Network {
  passphrase: string;
  rpcUrl: string;
  explorer: string;
  /** Where the services are that each guard a part of every folder's key. Their order matters. */
  keepers: string[];
  directory: string;
  drive: string;
  /** The account contract's code. Each person gets their own copy running it. */
  accountCode: string;
  /** Whoever puts accounts on Stellar. Account addresses are worked out from this key, so it must never change. */
  deployer: string;
  /** XLM itself, as a contract. */
  xlm: string;
  /** Circle's test USDC. */
  usdc: string;
}

/** The addresses are written by contracts/scripts/publish.ts. */
export const testnet: Network = {
  passphrase: "Test SDF Network ; September 2015",
  rpcUrl: "https://soroban-testnet.stellar.org",
  explorer: "https://stellar.expert/explorer/testnet",
  keepers: ["https://meridio-api.fly.dev/keeper", "https://keeper-2.meridioapp.xyz", "https://keeper-3.meridioapp.xyz"],
  directory: "CBVE3ELRCCIDZRA2FXV2GL25GQAXJBT5ON5K7QVGGZA323AZMDRTVJLN",
  drive: "CAQABUTZZNCF3I2EMG3LVDYWNO7D664YBHBOEVBCKDW426Y3B6MGTSST",
  accountCode: "6a273c72f2a6bb9260e6caf7a353b3eaa4cbd2abc04eff0f4d6a6a9c94d62d07",
  deployer: "GDT7ZHSYJ4MHODSORIEDBGO4KENHMS2HQTRGVUAUWVBDS3NRLC2HQ5NH",
  xlm: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  usdc: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
};
