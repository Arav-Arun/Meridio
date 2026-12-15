import type { Network } from "./rules.ts";

/** Written by apps/api/scripts/deploy.ts. */
export const testnet: Network = {
  passphrase: "Test SDF Network ; September 2015",
  contract: "CA3PIAIII2QA7M7PTVTEPUHJRGEYNTYVGLM27W2CNNYQU4Q66J6JX6UT",
  deals: "CD7VJEI2B5QL4EGFL6FY2YAXDSCJZZKBM2BKLSDIVNT7KB4SIZPL7SY2",
  // XLM itself.
  token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  accountCode: "aa608f279a0c76124ed7b0d1bb24e86f253b870798e83a6b57b7d386c82692d0",
};
