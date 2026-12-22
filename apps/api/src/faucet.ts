import { Address, Asset, Keypair, nativeToScVal, Operation } from "@stellar/stellar-sdk";
import { type Chain, ContractRefused } from "@meridio/core";
import type { Relayer } from "./relayer.ts";

const FRIENDBOT = "https://friendbot.stellar.org";
/** Who issues test USDC: Circle. */
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const UNITS = 10_000_000n;
const GIFT = 10n * UNITS;
const STOCK = "200";
/** Far more than it has ever cost, so an empty market can't drain the account. */
const MOST_XLM = "500";

/** Hands out test money, so that anyone can try buying a file. Only for the test network. */
export class Faucet {
  private readonly chain: Chain;
  private readonly relayer: Relayer;
  private readonly bank: Keypair;
  private stocking: Promise<unknown> = Promise.resolve();

  constructor(chain: Chain, relayer: Relayer, bankSecret: string) {
    this.chain = chain;
    this.relayer = relayer;
    this.bank = Keypair.fromSecret(bankSecret);
  }

  /** Friendbot gives XLM once to each account. USDC comes from our own stock. */
  async give(account: string): Promise<void> {
    await fetch(`${FRIENDBOT}?addr=${account}`).catch(() => undefined);
    this.stocking = this.stocking.catch(() => undefined).then(() => this.restock());
    await this.stocking;
    const bank = this.bank.publicKey();
    const args = [new Address(bank).toScVal(), new Address(account).toScVal(), nativeToScVal(GIFT, { type: "i128" })];
    await this.relayer.send(Operation.invokeContractFunction({ contract: this.chain.network.usdc, function: "transfer", args, source: bank }), this.bank);
  }

  /** Buys USDC with XLM on Stellar's own exchange when there isn't enough left. */
  private async restock(): Promise<void> {
    const bank = this.bank.publicKey();
    // Until its first purchase the account can't hold USDC, and the token refuses to say how much it has.
    const left = await this.chain.balance(this.chain.network.usdc, bank).catch((error: unknown) => {
      if (error instanceof ContractRefused) return 0n;
      throw error;
    });
    if (left >= GIFT) return;
    await this.relayer.sendPlain(
      [
        Operation.changeTrust({ asset: USDC, source: bank }),
        Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: MOST_XLM, destination: bank, destAsset: USDC, destAmount: STOCK, path: [], source: bank }),
      ],
      this.bank,
    );
  }
}
