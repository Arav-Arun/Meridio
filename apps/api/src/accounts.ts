import { type Bytes, type Network, toHex } from "@meridio/core";
import { hash, Keypair, Operation, StrKey, xdr } from "@stellar/stellar-sdk";
import { arg, ChainError, type Stellar } from "./stellar.ts";

const FRIENDBOT = "https://friendbot.stellar.org/";

/** Passkey accounts: contracts on Stellar that only their owner's passkey can spend from. */
export class Accounts {
  private readonly stellar: Stellar;
  private readonly network: Network;
  /** Every account's address is worked out from this key, so it must stay the same. It holds no customer money. */
  private readonly deployer: Keypair;

  constructor(stellar: Stellar, network: Network, deployerSecret: string) {
    this.stellar = stellar;
    this.network = network;
    this.deployer = Keypair.fromSecret(deployerSecret);
  }

  address(salt: Bytes): string {
    const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
      new xdr.HashIdPreimageContractId({
        networkId: new Uint8Array(hash(new TextEncoder().encode(this.network.passphrase) as never)),
        contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
          new xdr.ContractIdPreimageFromAddress({ address: arg.scAddress(this.deployer.publicKey()), salt }),
        ),
      }),
    );
    return StrKey.encodeContract(hash(preimage.toXDR() as never));
  }

  async create(salt: Bytes, key: Bytes): Promise<void> {
    if (await this.exists(salt)) return;
    const operation = Operation.createCustomContract({
      address: arg.account(this.deployer.publicKey()),
      wasmHash: Buffer.from(this.network.accountCode, "hex"),
      salt: Buffer.from(salt),
      constructorArgs: [arg.bytes(key)],
      source: this.deployer.publicKey(),
    });
    await this.stellar.submit(operation, { owner: this.deployer });
  }

  exists(salt: Bytes): Promise<boolean> {
    return this.stellar.hasContract(this.address(salt));
  }

  async balance(address: string): Promise<bigint> {
    try {
      return (await this.stellar.read("balance", [arg.address(address)], this.network.token)) as bigint;
    } catch (error) {
      // A wallet that has never held XLM doesn't exist on Stellar yet.
      if (error instanceof ChainError && error.code !== "unavailable") return 0n;
      throw error;
    }
  }

  /** Test XLM only. Friendbot doesn't exist on the main network. */
  async topUp(address: string): Promise<void> {
    const response = await fetch(`${FRIENDBOT}?addr=${address}`);
    if (!response.ok) throw new ChainError("unavailable", `Friendbot answered ${response.status} for ${address}`);
  }

  async send(from: string, to: string, amount: bigint, permission: string): Promise<void> {
    const args = [arg.address(from), arg.address(to), arg.i128(amount)];
    await this.stellar.call("transfer", args, { contract: this.network.token, auth: [readPermission(permission, from)] });
  }
}

/**
 * Reads a signed permission and checks whose it is. Without this check, someone could write one that leans on the
 * account paying our network fees, and spend our money.
 */
export function readPermission(text: string, owner: string): xdr.SorobanAuthorizationEntry {
  const entry = xdr.SorobanAuthorizationEntry.fromXDR(text, "base64");
  const { credentials } = entry;
  const signedBy = credentials.type === "sorobanCredentialsAddressV2" && credentials.addressV2.address.toXDR("base64");
  if (signedBy !== arg.scAddress(owner).toXDR("base64")) throw new Error(`Not a permission from ${owner}`);
  return entry;
}

/** A new passkey's public key, as an uncompressed point. */
export const isPasskey = (key: Bytes): boolean => key.length === 65 && toHex(key.subarray(0, 1)) === "04";
