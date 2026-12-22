import { Account, Address, BASE_FEE, contract, hash, Keypair, nativeToScVal, Operation, rpc, scValToNative, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { type Bytes, concat, fromHex, random, sha256, toHex, utf8 } from "./bytes.ts";
import { DriveError } from "./client/errors.ts";
import * as account from "./generated/account.ts";
import * as directory from "./generated/directory.ts";
import * as drive from "./generated/drive.ts";
import type { Pass } from "./identity.ts";
import type { Network } from "./networks.ts";

/** One call to a contract, ready to be signed and sent. */
export interface Call {
  contract: string;
  method: string;
  args: xdr.ScVal[];
  /** One plain sentence for the person signing. It ends up on Stellar, so it never mentions names or files. */
  says: string;
  /** Calls this one makes for the same person, such as a payment. */
  calls?: Call[];
}

type Methods = Record<string, { args: object; result: unknown }>;

/** A contract's description of itself, used to turn plain values into what it expects and back. */
class Interface<M> {
  readonly spec: contract.Spec;

  constructor(spec: string[]) {
    this.spec = new contract.Spec(spec);
  }

  args<N extends keyof M & string>(method: N, args: M[N] extends Methods[string] ? M[N]["args"] : never): xdr.ScVal[] {
    return this.spec.funcArgsToScVals(method, args);
  }

  result<N extends keyof M & string>(method: N, value: xdr.ScVal): M[N] extends Methods[string] ? M[N]["result"] : never {
    const result: unknown = this.spec.funcResToNative(method, value);
    return (result instanceof contract.Ok ? result.unwrap() : result) as never;
  }

  type(name: string): xdr.ScSpecTypeDef {
    return xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name }));
  }
}

export const accountInterface = new Interface<account.Methods>(account.spec);
export const directoryInterface = new Interface<directory.Methods>(directory.spec);
export const driveInterface = new Interface<drive.Methods>(drive.spec);

/** Whoever approves a call: one of an account's owners, one of its devices, the assistant, or a pass. */
export interface Signer {
  account: string;
  sign(payload: Bytes, says: string): Promise<account.Proof | xdr.ScVal>;
}

/** A pass is an ordinary Stellar account, so it signs the way Stellar itself expects. */
export const passProof = ({ signing }: Pass, payload: Bytes): xdr.ScVal =>
  nativeToScVal([{ public_key: signing.public, signature: signing.sign(payload) }], { type: { public_key: ["symbol", null], signature: ["symbol", null] } } as never);

/** How long a signature can wait before Stellar refuses it, in ledgers of about five seconds. */
const SIGNATURE_LASTS = 60;

/** Signs a permission for exactly one call, usable once. Meridio's relayer then sends it and pays the fee. */
export async function authorize(network: Network, signer: Signer, call: Call, ledger: number): Promise<string> {
  const invocation = invocationOf(call);
  const address = new Address(signer.account).toScAddress();
  const nonce = new DataView(random(8).buffer).getBigInt64(0);
  const signatureExpirationLedger = ledger + SIGNATURE_LASTS;
  const networkId = await sha256(utf8(network.passphrase));
  const request = xdr.HashIdPreimage.envelopeTypeSorobanAuthorizationWithAddress(
    new xdr.HashIdPreimageSorobanAuthorizationWithAddress({ networkId, nonce, signatureExpirationLedger, address, invocation }),
  );
  const proof = await signer.sign(await sha256(request.toXDR()), call.says);
  const signature = proof instanceof xdr.ScVal ? proof : accountInterface.spec.nativeToScVal(proof, accountInterface.type("Proof"));
  const credentials = xdr.SorobanCredentials.sorobanCredentialsAddressV2(
    new xdr.SorobanAddressCredentials({ address, nonce, signatureExpirationLedger, signature }),
  );
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: invocation }).toXDR("base64");
}

function invocationOf({ contract, method, args, calls = [] }: Call): xdr.SorobanAuthorizedInvocation {
  const contractFn = new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args });
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(contractFn),
    subInvocations: calls.map(invocationOf),
  });
}

/** What an account's address comes from: a wallet's public key, or a random number that a passkey carries with it. */
export interface Origin {
  kind: account.Owner["tag"];
  seed: Uint8Array;
}

export const walletOrigin = ({ tag, values: [seed] }: account.Owner): Origin => ({ kind: tag, seed });

/**
 * The kind is part of it, so nobody can make a passkey whose account takes the address that a wallet is going to get.
 * So is the drive, because an account only works with the one it was made for.
 */
export const accountSalt = ({ drive: address }: Network, { kind, seed }: Origin): Bytes =>
  new Uint8Array(hash(concat(utf8(`Meridio account for ${kind} `), seed, StrKey.decodeContract(address))));

/** Where somebody's account lives. Worked out here, so nobody has to be trusted to say. */
export function accountAddress(network: Network, origin: Origin): string {
  const { passphrase, deployer } = network;
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(utf8(passphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt: accountSalt(network, origin) }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

/** The drive contract's "there is no such folder", from contracts/drive/src/types.rs. */
const NOT_FOUND = 1;

/** Whether the drive contract answered that there is no such folder. */
export const isMissingFolder = (error: unknown): boolean => error instanceof ContractRefused && error.code === NOT_FOUND;

export class ContractRefused extends Error {
  /** The contract's own error number, if it gave one. */
  readonly code: number | undefined;
  /** Whether the person's own account said no, because of the key that signed. */
  readonly byAccount: boolean;

  constructor(detail: string) {
    super(detail);
    this.name = "ContractRefused";
    // Only the first error is the answer. Later ones are from the log, such as an account turning a key away.
    const code = /^\D*?Error\(Contract, #(\d+)\)/.exec(detail.split("\n")[0]!)?.[1];
    this.code = code === undefined ? undefined : Number(code);
    this.byAccount = /^\D*?Error\(Auth,/.test(detail);
  }
}

/** Reading costs nothing and needs no account, so any address can stand in as the sender. */
const NOBODY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** Stellar answers about this many entries in one question. */
const ENTRIES_AT_ONCE = 200;

/** Where the drive contract keeps a folder, from `Data::Folder` in contracts/drive/src/store.rs. */
const folderEntry = (drive: string, id: string): xdr.LedgerKey =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(drive).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Folder"), xdr.ScVal.scvBytes(fromHex(id, 32))]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

const TRIES = 3;
const WAIT_MS = 500;

/** Stellar's public servers are sometimes busy for a moment, so a question that failed is asked again. */
async function patiently<T>(ask: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await ask();
    } catch (error) {
      if (tries === TRIES) throw new DriveError("unavailable", `Stellar didn't answer: ${error instanceof Error ? error.message : String(error)}`);
      await new Promise((resolve) => setTimeout(resolve, WAIT_MS * 2 ** tries));
    }
  }
}

/** Reads contracts straight from Stellar. No server of ours is in between. */
export class Chain {
  readonly network: Network;
  readonly rpc: rpc.Server;

  constructor(network: Network) {
    this.network = network;
    this.rpc = new rpc.Server(network.rpcUrl);
  }

  async ledger(): Promise<number> {
    return (await patiently(() => this.rpc.getLatestLedger())).sequence;
  }

  /** Whether this account is on Stellar yet. */
  async exists(account: string): Promise<boolean> {
    if (await this.codeOf(account)) return true;
    // An account nobody used for a month is archived, which hides it here. Calling it brings it back.
    return this.account(account, "owners").then(() => true, (error: unknown) => {
      if (error instanceof ContractRefused) return false;
      throw error;
    });
  }

  /** The hash of the code that a contract runs. Nothing if it isn't on Stellar, or is archived. */
  async codeOf(contract: string): Promise<string | undefined> {
    const instance = new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    });
    const [entry] = (await patiently(() => this.rpc.getLedgerEntries(xdr.LedgerKey.contractData(instance)))).entries;
    if (entry?.val.type !== "contractData" || entry.val.contractData.val.type !== "scvContractInstance") return undefined;
    const { executable } = entry.val.contractData.val.instance;
    return executable.type === "contractExecutableWasm" ? toHex(executable.wasmHash.value) : undefined;
  }

  /** Whether an ordinary account, such as a pass, is on Stellar yet. */
  async hasAccount(address: string): Promise<boolean> {
    const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrPublicKey() }));
    return (await patiently(() => this.rpc.getLedgerEntries(key))).entries.length > 0;
  }

  /** Which of these folders Stellar would archive within this many ledgers. Ones already archived, or gone, are left out. */
  async endingWithin(folders: string[], ledgers: number): Promise<string[]> {
    const ending: string[] = [];
    for (let at = 0; at < folders.length; at += ENTRIES_AT_ONCE) {
      const ids = folders.slice(at, at + ENTRIES_AT_ONCE);
      const keys = ids.map((id) => folderEntry(this.network.drive, id));
      const names = new Map(keys.map((key, i) => [key.toXDR("base64"), ids[i]!]));
      const { entries, latestLedger } = await patiently(() => this.rpc.getLedgerEntries(...keys));
      for (const { key, liveUntilLedgerSeq } of entries) {
        const left = (liveUntilLedgerSeq ?? Infinity) - latestLedger;
        if (left >= 0 && left < ledgers) ending.push(names.get(key.toXDR("base64"))!);
      }
    }
    return ending;
  }

  async read(contract: string, method: string, args: xdr.ScVal[]): Promise<xdr.ScVal> {
    const operation = Operation.invokeContractFunction({ contract, function: method, args });
    const transaction = new TransactionBuilder(new Account(NOBODY, "0"), { fee: BASE_FEE, networkPassphrase: this.network.passphrase })
      .addOperation(operation)
      .setTimeout(30)
      .build();
    const answer = await patiently(() => this.rpc.simulateTransaction(transaction));
    if (rpc.Api.isSimulationError(answer)) throw new ContractRefused(answer.error);
    if (!answer.result) throw new Error("Stellar gave no answer");
    return answer.result.retval;
  }

  async drive<N extends keyof drive.Methods>(method: N, args: drive.Methods[N]["args"]): Promise<drive.Methods[N]["result"]> {
    return driveInterface.result(method, await this.read(this.network.drive, method, driveInterface.args(method, args as never)));
  }

  async directory<N extends keyof directory.Methods>(method: N, args: directory.Methods[N]["args"]): Promise<directory.Methods[N]["result"]> {
    return directoryInterface.result(method, await this.read(this.network.directory, method, directoryInterface.args(method, args as never)));
  }

  async account<N extends "keys" | "owners">(address: string, method: N): Promise<account.Methods[N]["result"]> {
    return accountInterface.result(method, await this.read(address, method, []));
  }

  async balance(token: string, who: string): Promise<bigint> {
    return scValToNative(await this.read(token, "balance", [new Address(who).toScVal()])) as bigint;
  }
}

/** A payment in any Stellar token. */
export function transfer(token: string, from: string, to: string, amount: bigint, says: string): Call {
  const args = [new Address(from).toScVal(), new Address(to).toScVal(), nativeToScVal(amount, { type: "i128" })];
  return { contract: token, method: "transfer", args, says };
}
