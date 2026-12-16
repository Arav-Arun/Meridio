import { Address, xdr } from "@stellar/stellar-sdk";
import { fromBase64, type Network } from "@meridio/core";
import type { Relayer } from "./relayer.ts";

export interface RelayRequest {
  contract: string;
  method: string;
  args: string[];
  auth: string[];
}

export interface Permitted {
  contract: string;
  method: string;
  args: xdr.ScVal[];
  auth: xdr.SorobanAuthorizationEntry[];
}

const ACCOUNT_METHODS = ["add_key", "remove_key", "add_owner", "remove_owner"];
const DIRECTORY_METHODS = ["claim", "set_keys", "renew"];

/**
 * Decides what we pay for: one call to Meridio's own contracts, or a payment, signed by one person's account. The payer's
 * own address must never appear in a permission, or somebody could spend our money with it.
 */
export function readRequest(network: Network, relayer: Pick<Relayer, "isPayer">, { contract, method, args, auth }: RelayRequest): Permitted {
  const [permission, ...others] = auth.map((entry) => xdr.SorobanAuthorizationEntry.fromXDR(entry, "base64"));
  if (!permission || others.length > 0) throw new Error("Expected one permission");
  const { credentials, rootInvocation } = permission;
  if (credentials.type !== "sorobanCredentialsAddressV2") throw new Error("Expected a permission that names its account");
  const account = Address.fromScAddress(credentials.addressV2.address).toString();
  if (relayer.isPayer(account)) throw new Error("This is one of our own accounts");
  // A pass is an ordinary Stellar account. It may only change folders, and Stellar checks which.
  if (!account.startsWith("C") && contract !== network.drive) throw new Error("Expected a person's account");

  const ours =
    contract === network.drive ||
    (contract === network.directory && DIRECTORY_METHODS.includes(method)) ||
    (contract === account && ACCOUNT_METHODS.includes(method)) ||
    ([network.usdc, network.xlm].includes(contract) && method === "transfer");
  if (!ours) throw new Error(`We don't pay for ${method} on ${contract}`);

  const { function: signed } = rootInvocation;
  if (signed.type !== "sorobanAuthorizedFunctionTypeContractFn") throw new Error("Expected a contract call");
  const values = args.map((arg) => xdr.ScVal.fromXDR(fromBase64(arg)));
  const asked = new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args: values });
  if (signed.contractFn.toXDR("base64") !== asked.toXDR("base64")) throw new Error("The permission is for another call");
  return { contract, method, args: values, auth: [permission] };
}
