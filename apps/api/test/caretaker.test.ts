import assert from "node:assert/strict";
import { test } from "node:test";
import { testnet, toHex } from "@meridio/core";
import { scValToNative, type xdr } from "@stellar/stellar-sdk";
import { Caretaker } from "../src/caretaker.ts";

test("renews only what runs out, and carries on when one can't be renewed", async () => {
  const [fresh, ending, broken] = ["a", "b", "c"].map((letter) => letter.repeat(64)) as [string, string, string];
  const renewed: string[] = [];
  const chain = { network: testnet, endingWithin: async (folders: string[]) => folders.filter((id) => id !== fresh) };
  const relayer = {
    call: async (contract: string, method: string, [id]: xdr.ScVal[]) => {
      assert.deepEqual([contract, method], [testnet.drive, "renew"]);
      const name = toHex(scValToNative(id!) as Uint8Array);
      if (name === broken) throw new Error("busy");
      renewed.push(name);
      return "tx";
    },
  };
  const caretaker = new Caretaker(chain, relayer, { folders: () => [fresh, broken, ending] });
  assert.deepEqual(await caretaker.renew(), [ending]);
  assert.deepEqual(renewed, [ending]);
});
