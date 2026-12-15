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
  directory: "CC2RUO4TLXJFDO3EGAYRZZPRXK63EJRN4JD6NJQBKVY3K62VQIENNCJA",
  drive: "CCIMYGCTTIZIBVVU6HZH42G4HEUZO46573F4VWAY6KIBQLQNFXZDCJAW",
  accountCode: "91703d5a565d48077dc2ffb9df6d6c558a5b691fafdb4f39962a4ab6c9ddaf3a",
  deployer: "GDT7ZHSYJ4MHODSORIEDBGO4KENHMS2HQTRGVUAUWVBDS3NRLC2HQ5NH",
  xlm: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  usdc: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
};
