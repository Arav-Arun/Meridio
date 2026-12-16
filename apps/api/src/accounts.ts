import { Address, Keypair, Operation, StrKey } from "@stellar/stellar-sdk";
import { accountAddress, accountInterface, accountSalt, type Bytes, type Chain, fromHex, type Owner, Role, viewAs, walletOrigin } from "@meridio/core";
import type { Relayer } from "./relayer.ts";

/** What Stellar asks of every account, so that nobody fills the ledger for free. */
const LEAST_XLM = "1";
const KEY_LENGTH: Record<Owner["tag"], number> = { Passkey: 65, Ethereum: 20, Stellar: 32 };

export function readOwner(kind: string, key: string): Owner {
  if (!Object.hasOwn(KEY_LENGTH, kind)) throw new Error("Unknown kind of owner");
  const tag = kind as Owner["tag"];
  return { tag, values: [fromHex(key, KEY_LENGTH[tag])] };
}

/** A passkey made a moment ago, which nobody else can know. So its account can start with a device already in it. */
export interface NewPasskey {
  /** The random number it carries, which picks the account's address. */
  seed: Bytes;
  device: Bytes;
  until: bigint;
}

/** Puts people's account contracts on Stellar. Once there, we have no say over them. */
export class Accounts {
  private readonly chain: Chain;
  private readonly relayer: Relayer;
  private readonly deployer: Keypair;

  constructor(chain: Chain, relayer: Relayer, deployerSecret: string) {
    this.chain = chain;
    this.relayer = relayer;
    this.deployer = Keypair.fromSecret(deployerSecret);
    if (this.deployer.publicKey() !== chain.network.deployer) throw new Error("DEPLOYER_SECRET doesn't belong to the deployer in networks.ts");
  }

  /** Puts a pass on Stellar, so it can sign changes. Only for one that was really let into this folder. */
  async openPass(pass: string, folder: string): Promise<boolean> {
    if (!StrKey.isValidEd25519PublicKey(pass)) return false;
    if ((await viewAs({ chain: this.chain }, folder, pass)).access.role === Role.None) return false;
    if (!(await this.chain.hasAccount(pass))) await this.relayer.sendPlain([Operation.createAccount({ destination: pass, startingBalance: LEAST_XLM })]);
    return true;
  }

  async create(owner: Owner, passkey?: NewPasskey): Promise<void> {
    // Anyone can know a wallet's address, so only the wallet itself may add a device.
    if ((owner.tag === "Passkey") !== Boolean(passkey)) throw new Error("Only a passkey brings its own device");
    const { network } = this.chain;
    const origin = passkey ? { kind: owner.tag, seed: passkey.seed } : walletOrigin(owner);
    if (await this.chain.exists(accountAddress(network, origin))) return;
    const home = { directory: network.directory, drive: network.drive };
    const args = accountInterface.spec.funcArgsToScVals("__constructor", { owner, home, keys: passkey ? [[passkey.device, { until: passkey.until, reach: { tag: "Device" } }]] : [] });
    const operation = Operation.createCustomContract({
      address: new Address(this.deployer.publicKey()),
      wasmHash: fromHex(network.accountCode, 32),
      salt: accountSalt(network, origin),
      constructorArgs: args,
      source: this.deployer.publicKey(),
    });
    await this.relayer.send(operation, this.deployer);
  }
}
