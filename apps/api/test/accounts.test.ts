import assert from "node:assert/strict";
import { test } from "node:test";
import { concat, passkeySignature, permit, random, testnet, transfer } from "@meridio/core";
import { Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { readPermission } from "../src/accounts.ts";

const der = concat(Uint8Array.of(0x30, 6, 2, 1, 1, 2, 1, 1));
const sign = async () => passkeySignature(random(37), random(10), der);
const account = () => StrKey.encodeContract(Buffer.from(random(32)) as never);

test("a permission counts only for the account that signed it", async () => {
  const [buyer, other] = [account(), account()];
  const text = await permit(testnet, { address: buyer, sign }, transfer(testnet, buyer, other, 5n), 100);
  assert.ok(readPermission(text, buyer));
  assert.throws(() => readPermission(text, other));
});

test("nobody can borrow the authority of the account that pays our fees", async () => {
  const buyer = account();
  const real = xdr.SorobanAuthorizationEntry.fromXDR(
    await permit(testnet, { address: buyer, sign }, transfer(testnet, buyer, account(), 5n), 100),
    "base64",
  );
  const leaning = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: real.rootInvocation,
  }).toXDR("base64");
  for (const owner of [buyer, Keypair.random().publicKey()]) assert.throws(() => readPermission(leaning, owner));
});
