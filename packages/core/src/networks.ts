export interface Network {
  passphrase: string;
  rpcUrl: string;
  explorer: string;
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
  directory: "CAX5SLRKRRU2DMN3NVPNLCPO2IC6ADSM5K5PBL5BDE6VY3ECM2NGRSLN",
  drive: "CB7757FJI57T6V7MSMEMPTEXBWECW3B7WSCVKSIA76WDVX4BK4TVSUJG",
  accountCode: "f5ece2823353fcbcc0c2013f5bd85d557a33d4f204306061878ff32c7696105b",
  deployer: "GDT7ZHSYJ4MHODSORIEDBGO4KENHMS2HQTRGVUAUWVBDS3NRLC2HQ5NH",
  xlm: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  usdc: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
};
