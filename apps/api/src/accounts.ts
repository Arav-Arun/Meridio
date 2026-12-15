import { Address, Keypair, Operation } from "@stellar/stellar-sdk";
import { accountAddress, accountInterface, accountSalt, type Bytes, type Chain, fromHex, type Owner, same, walletSalt } from "@meridio/core";
import type { Relayer } from "./relayer.ts";

const KEY_LENGTH: Record<Owner["tag"], number> = { Passkey: 65, Ethereum: 20, Stellar: 32 };

export function readOwner(kind: string, key: string): Owner {
  if (!Object.hasOwn(KEY_LENGTH, kind)) throw new Error("Unknown kind of owner");
  const tag = kind as Owner["tag"];
  return { tag, values: [fromHex(key, KEY_LENGTH[tag])] };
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

  async create(salt: Bytes, owner: Owner, device?: { id: Bytes; until: bigint }): Promise<void> {
    if (owner.tag !== "Passkey") {
      // A wallet's address comes from the wallet. Without this check, somebody could take it first.
      if (!same(salt, await walletSalt(owner))) throw new Error("Wrong salt for this wallet");
      // Anyone can know a wallet's address, so only the wallet itself may add a device. A new passkey is known to nobody.
      if (device) throw new Error("A wallet has to approve its devices");
    }
    const { network } = this.chain;
    if (await this.chain.exists(accountAddress(network, salt))) return;
    const home = { directory: network.directory, drive: network.drive };
    const args = accountInterface.spec.funcArgsToScVals("__constructor", { owner, home, keys: device ? [[device.id, { until: device.until, reach: { tag: "Device" } }]] : [] });
    const operation = Operation.createCustomContract({
      address: new Address(this.deployer.publicKey()),
      wasmHash: fromHex(network.accountCode, 32),
      salt: accountSalt(network, salt),
      constructorArgs: args,
      source: this.deployer.publicKey(),
    });
    await this.relayer.send(operation, this.deployer);
  }
}
