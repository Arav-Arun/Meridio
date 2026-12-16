import assert from "node:assert/strict";
import { test } from "node:test";
import { Address, Keypair, nativeToScVal, StrKey, xdr } from "@stellar/stellar-sdk";
import { random, testnet, toBase64 } from "@meridio/core";
import { Limits } from "../src/limits.ts";
import { readRequest, type RelayRequest } from "../src/permissions.ts";

const person = StrKey.encodeContract(Buffer.from(random(32)));
const someToken = StrKey.encodeContract(Buffer.from(random(32)));
const payer = Keypair.random().publicKey();
const relayer = { isPayer: (address: string) => address === payer };
const args = [nativeToScVal("ana"), nativeToScVal(7, { type: "u32" })];

function permission(account: string, contract: string, method: string, values = args): string {
  const fn = xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
    new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args: values }),
  );
  const address = new xdr.SorobanAddressCredentials({ address: new Address(account).toScAddress(), nonce: 1n, signatureExpirationLedger: 1, signature: xdr.ScVal.scvVoid() });
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(address),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: fn, subInvocations: [] }),
  }).toXDR("base64");
}

const request = (contract: string, method: string, change: Partial<RelayRequest> = {}): RelayRequest => ({
  contract,
  method,
  args: args.map((arg) => toBase64(new Uint8Array(arg.toXDR()))),
  auth: [permission(person, contract, method)],
  ...change,
});
const read = (asked: RelayRequest) => readRequest(testnet, relayer, asked);

test("pays for Meridio's own calls and for payments, signed by one person", () => {
  for (const [contract, method] of [[testnet.drive, "share"], [testnet.directory, "claim"], [person, "add_key"], [person, "add_owner"], [testnet.usdc, "transfer"]] as const) {
    assert.equal(read(request(contract, method)).method, method);
  }
});

test("doesn't pay for anything else", () => {
  for (const [contract, method] of [[testnet.xlm, "burn"], [someToken, "transfer"], [testnet.directory, "upgrade"], [person, "anything"]] as const) {
    assert.throws(() => read(request(contract, method)), /don't pay/);
  }
});

test("refuses a permission for another call, none, or several", () => {
  const one = permission(person, testnet.drive, "share");
  assert.throws(() => read(request(testnet.drive, "revoke", { auth: [one] })), /another call/);
  assert.throws(() => read(request(testnet.drive, "share", { auth: [permission(person, testnet.drive, "share", [])] })), /another call/);
  for (const auth of [[], [one, one]]) assert.throws(() => read(request(testnet.drive, "share", { auth })), /one permission/);
});

test("lets a pass change folders and nothing else, and never our own accounts", () => {
  const pass = Keypair.random().publicKey();
  assert.equal(read(request(testnet.drive, "commit", { auth: [permission(pass, testnet.drive, "commit")] })).method, "commit");
  assert.throws(() => read(request(testnet.directory, "claim", { auth: [permission(pass, testnet.directory, "claim")] })), /person's account/);
  assert.throws(() => read(request(testnet.drive, "share", { auth: [permission(payer, testnet.drive, "share")] })), /our own accounts/);
});

test("limits each visitor on their own, and starts again after a while", (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const limits = new Limits();
  const use = (who: string) => limits.use(who, 1, 2, 1000);
  assert.deepEqual([use("a"), use("a"), use("a"), use("b")], [true, true, false, true]);
  t.mock.timers.tick(1001);
  assert.equal(use("a"), true);
});
