import { setTimeout as sleep } from "node:timers/promises";
import { BASE_FEE, Keypair, Operation, rpc, type Transaction, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { ContractRefused, type Network } from "@meridio/core";

/** Stellar says "try again later" when a ledger is full. */
const SEND_TRIES = 6;
const SEND_AGAIN_MS = 1_000;
/** How long a transaction may wait to get in, in seconds. */
const VALID_FOR = 60;
const CONFIRM_EVERY_MS = 500;
/** A little longer than that. Giving up earlier would report a failure for something that can still happen. */
const CONFIRM_TRIES = ((VALID_FOR + 5) * 1000) / CONFIRM_EVERY_MS;
/** 2 XLM. Ordinary calls cost a small part of this, so anything above it is somebody wasting our money. */
const MAX_FEE = 20_000_000n;

/** Sends transactions and pays their fees, so nobody using Meridio needs any XLM. */
export class Relayer {
  private readonly rpc: rpc.Server;
  private readonly passphrase: string;
  private readonly idle: Keypair[];
  private readonly addresses: Set<string>;
  private readonly waiting: ((payer: Keypair) => void)[] = [];

  constructor({ rpcUrl, passphrase }: Network, payers: string[]) {
    this.rpc = new rpc.Server(rpcUrl);
    this.passphrase = passphrase;
    this.idle = payers.map((secret) => Keypair.fromSecret(secret));
    this.addresses = new Set(this.idle.map((payer) => payer.publicKey()));
  }

  isPayer(address: string): boolean {
    return this.addresses.has(address);
  }

  call(contract: string, method: string, args: xdr.ScVal[], auth: xdr.SorobanAuthorizationEntry[]): Promise<string> {
    return this.send(Operation.invokeContractFunction({ contract, function: method, args, auth }));
  }

  /** Waits until Stellar confirms, then returns the transaction's hash. `signer` also signs, if the call needs it. */
  async send(operation: xdr.Operation, signer?: Keypair): Promise<string> {
    const payer = await this.borrow();
    try {
      const draft = await this.build(payer, operation);
      const ready = rpc.assembleTransaction(draft, await this.simulate(draft)).build();
      if (BigInt(ready.fee) > MAX_FEE) throw new ContractRefused(`This call would cost ${ready.fee} stroops`);
      ready.sign(payer);
      if (signer) ready.sign(signer);
      return await this.confirm(ready);
    } finally {
      this.giveBack(payer);
    }
  }

  /** Payments and trades that don't call a contract. `signer` is who they belong to, if that isn't us. */
  async sendPlain(operations: xdr.Operation[], signer?: Keypair): Promise<string> {
    const payer = await this.borrow();
    try {
      const tx = await this.build(payer, ...operations);
      tx.sign(payer, ...(signer ? [signer] : []));
      return await this.confirm(tx);
    } finally {
      this.giveBack(payer);
    }
  }

  private async build(payer: Keypair, ...operations: xdr.Operation[]): Promise<Transaction> {
    const account = await this.rpc.getAccount(payer.publicKey());
    const draft = new TransactionBuilder(account, { fee: String(Number(BASE_FEE) * 10), networkPassphrase: this.passphrase });
    for (const operation of operations) draft.addOperation(operation);
    return draft.setTimeout(VALID_FOR).build();
  }

  private async simulate(tx: Transaction): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
    const result = await this.rpc.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(result)) throw new ContractRefused(result.error);
    return result;
  }

  private async confirm(tx: Transaction): Promise<string> {
    let { hash, status } = await this.rpc.sendTransaction(tx);
    for (let tries = 1; status === "TRY_AGAIN_LATER" && tries < SEND_TRIES; tries++) {
      await sleep(SEND_AGAIN_MS * tries);
      ({ hash, status } = await this.rpc.sendTransaction(tx));
    }
    if (status === "ERROR" || status === "TRY_AGAIN_LATER") throw new Error(`Stellar didn't accept the transaction: ${status}`);
    const done = await this.rpc.pollTransaction(hash, { attempts: CONFIRM_TRIES, sleepStrategy: () => CONFIRM_EVERY_MS });
    if (done.status === "SUCCESS") return hash;
    if (done.status === "NOT_FOUND") throw new Error(`Transaction ${hash} wasn't confirmed in time`);
    // Two changes can pass the first check together, and Stellar lets only one through. Checking again says why.
    if (tx.operations[0]?.type === "invokeHostFunction") await this.simulate(tx);
    throw new Error(`Transaction ${hash} failed`);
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
