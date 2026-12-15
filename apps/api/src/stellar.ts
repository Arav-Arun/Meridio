import { Address, BASE_FEE, Contract, Keypair, nativeToScVal, Operation, rpc, scValToNative, type Transaction, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import type { Network } from "@meridio/core";

/** Error codes from contracts/pass/src/lib.rs. */
const PASS_ERRORS = {
  1: "exists",
  2: "bad-rules",
  3: "not-found",
  4: "ended",
  5: "used",
  6: "needs-payment",
  7: "not-for-sale",
  8: "wrong-half",
  9: "too-early",
  10: "too-late",
} as const;

export type ChainErrorCode =
  | (typeof PASS_ERRORS)[keyof typeof PASS_ERRORS]
  | "already-signed"
  | "withdrawn"
  | "over"
  | "nothing-delivered"
  | "wrong-delivery"
  | "bad-split"
  | "rejected"
  | "unavailable";

/** What each of a contract's own error numbers means. */
export type ErrorCodes = Readonly<Record<number, ChainErrorCode>>;

export class ChainError extends Error {
  readonly code: ChainErrorCode;
  constructor(code: ChainErrorCode, detail: string) {
    super(detail);
    this.code = code;
  }
}

function contractError(detail: string, codes: ErrorCodes): ChainError {
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(detail)?.[1]);
  return new ChainError(codes[code] ?? "rejected", detail);
}

export const arg = {
  bytes: (b: Uint8Array): xdr.ScVal => xdr.ScVal.scvBytes(b as never),
  encoded: (b: Uint8Array): xdr.ScVal => xdr.ScVal.fromXDR(b as never),
  address: (text: string): xdr.ScVal => new Address(text).toScVal(),
  i128: (n: bigint): xdr.ScVal => nativeToScVal(n, { type: "i128" }),
  account: (text: string): Address => new Address(text),
  scAddress: (text: string): xdr.ScAddress => new Address(text).toScAddress(),
};

const CONFIRM_TRIES = 60;
const CONFIRM_EVERY_MS = 500;

interface CallOptions {
  contract?: string;
  auth?: xdr.SorobanAuthorizationEntry[];
  errors?: ErrorCodes;
}

/** Talks to Stellar and pays the network fees. */
export class Stellar {
  readonly server: rpc.Server;
  private readonly contract: string;
  private readonly passphrase: string;
  private readonly idle: Keypair[];
  private readonly reader: Keypair;
  private readonly waiting: ((payer: Keypair) => void)[] = [];

  constructor(rpcUrl: string, network: Network, payers: string[]) {
    this.server = new rpc.Server(rpcUrl);
    this.contract = network.contract;
    this.passphrase = network.passphrase;
    this.idle = payers.map((secret) => Keypair.fromSecret(secret));
    this.reader = this.idle[0]!;
  }

  /** Runs a call without sending it. Calls go to the pass contract unless another is named. */
  async read(method: string, args: xdr.ScVal[], contract = this.contract): Promise<unknown> {
    const operation = Operation.invokeContractFunction({ contract, function: method, args });
    const result = await this.simulate(await this.build(this.reader, operation));
    return result.result && scValToNative(result.result.retval);
  }

  /** Sends a call and waits until Stellar confirms it. `auth` holds permissions signed by others, such as a buyer. */
  call(method: string, args: xdr.ScVal[], { contract = this.contract, auth = [], errors }: CallOptions = {}): Promise<string> {
    return this.submit(Operation.invokeContractFunction({ contract, function: method, args, auth }), { errors });
  }

  /** Returns the transaction hash. `owner` also signs, when the operation acts for a fixed account. */
  async submit(operation: xdr.Operation, { owner, errors = PASS_ERRORS }: { owner?: Keypair; errors?: ErrorCodes | undefined } = {}): Promise<string> {
    const payer = await this.borrow();
    try {
      const tx = await this.build(payer, operation);
      const ready = rpc.assembleTransaction(tx, await this.simulate(tx, errors)).build();
      ready.sign(payer);
      if (owner && owner.publicKey() !== payer.publicKey()) ready.sign(owner);
      return await this.confirm(ready, errors);
    } finally {
      this.giveBack(payer);
    }
  }

  async hasContract(address: string): Promise<boolean> {
    const { entries } = await this.server.getLedgerEntries(new Contract(address).getFootprint());
    return entries.length > 0;
  }

  async ledger(): Promise<number> {
    return (await this.server.getLatestLedger()).sequence;
  }

  private async build(payer: Keypair, operation: xdr.Operation): Promise<Transaction> {
    const account = await this.server.getAccount(payer.publicKey());
    return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.passphrase })
      .addOperation(operation)
      .setTimeout(60)
      .build();
  }

  private async simulate(tx: Transaction, errors: ErrorCodes = PASS_ERRORS): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
    const result = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(result)) throw contractError(result.error, errors);
    return result;
  }

  private async confirm(tx: Transaction, errors: ErrorCodes): Promise<string> {
    const sent = await this.server.sendTransaction(tx);
    if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
      throw new ChainError("unavailable", `Stellar didn't accept the transaction: ${sent.status}`);
    }
    const done = await this.server.pollTransaction(sent.hash, { attempts: CONFIRM_TRIES, sleepStrategy: () => CONFIRM_EVERY_MS });
    if (done.status === "SUCCESS") return sent.hash;
    if (done.status === "FAILED") {
      // Two devices can pass the first check together, and Stellar lets only one through. Checking again says why.
      await this.simulate(tx, errors);
      throw new ChainError("rejected", `Transaction ${sent.hash} failed`);
    }
    throw new ChainError("unavailable", `Transaction ${sent.hash} wasn't confirmed in time`);
  }

  private borrow(): Promise<Keypair> {
    const payer = this.idle.pop();
    return payer ? Promise.resolve(payer) : new Promise((resolve) => this.waiting.push(resolve));
  }

  private giveBack(payer: Keypair): void {
    const next = this.waiting.shift();
    if (next) next(payer);
    else this.idle.unshift(payer);
  }
}
