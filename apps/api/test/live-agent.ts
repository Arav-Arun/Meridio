// Sells a folder on testnet and lets a program buy it over x402, with the standard client and no Meridio account.
// Needs a server that is already running (pnpm run dev).
import assert from "node:assert/strict";
import { decodePaymentResponseHeader } from "@x402/core/http";
import { newWallet, payingFetch } from "../scripts/agent.ts";
import type { Delivery } from "../src/x402.ts";
import { API, connect, network, step, tag, text, wallet } from "./live-helpers.ts";

const ana = connect();
await ana.signIn(await wallet());
await ana.claimName(`ana-${tag}`);
const notes = await ana.createFolder(ana.home, "Notes");
const chapters = await ana.createFolder(notes.id, "Chapters");
await ana.upload(notes.id, [text("Read this first", "Start.txt")]);
await ana.upload(chapters.id, [{ name: "Big.bin", data: new Blob([new Uint8Array(2_500_000).fill(7)]) }]);
const price = 20_000_000n;
await ana.sell({ folder: notes.id }, { price, token: network.usdc, days: 7, payees: [{ to: ana.me!.account, percent: 100 }], listing: { title: "Course notes", about: "Everything for the exam" } });
const address = `${API}/x402/${notes.id}`;

assert.equal((await fetch(address)).status, 402);
assert.equal((await fetch(`${API}/x402/${chapters.id}`)).status, 404);
const agent = await step("A program gets an ordinary Stellar wallet with test money", () => newWallet(API));
await assert.rejects(payingFetch(agent, 1)(address));
console.log("✓ It won't pay more than it was told to");

const bought = await step("It pays 2 USDC and gets the files", async () => {
  const answer = await payingFetch(agent, 5)(address);
  assert.equal(answer.status, 200, await answer.clone().text());
  assert.equal(decodePaymentResponseHeader(answer.headers.get("payment-response")!).success, true);
  return (await answer.json()) as Delivery;
});
assert.deepEqual(bought.files.map(({ name, size }) => [name, size]), [["Start.txt", 15], ["Chapters/Big.bin", 2_500_000]]);
assert.equal(await (await fetch(bought.files[0]!.url)).text(), "Read this first");
assert.equal((await (await fetch(bought.files[1]!.url)).arrayBuffer()).byteLength, 2_500_000);
assert.equal(await ana.balance(network.usdc), price);

await step("Ana sees who bought it", async () => {
  for (let tries = 0; tries < 20; tries++) {
    const { members } = await ana.accessList(notes.id);
    if (members.length > 1) return assert.deepEqual(members.map(({ account, kind }) => [account, kind]), [[undefined, "shop"], [agent.publicKey(), "buyer"]]);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  assert.fail("The buyer never showed up in the list");
});
await step("After the sale ends, the buyer keeps it and nobody else can buy", async () => {
  await ana.stopSelling(notes.id);
  assert.equal((await fetch(address)).status, 404);
  assert.equal((await fetch(bought.files[0]!.url)).status, 200);
  assert.equal((await fetch(bought.files[0]!.url.replace(agent.publicKey(), ana.me!.account))).status, 403);
});
await step("Taking the shop out of the list closes it to programs at once", async () => {
  await ana.unshare(notes.id, (await ana.accessList(notes.id)).members.filter(({ kind }) => kind === "shop"));
  assert.equal((await fetch(bought.files[0]!.url)).status, 403);
});
await step("With two sellers, programs are sent away", async () => {
  const other = connect();
  await other.signIn(await wallet());
  await other.claimName(`rahul-${tag}`);
  const payees = [other, ana].map(({ me }) => ({ to: me!.account, percent: 50 }));
  await ana.sell({ folder: notes.id }, { price, token: network.usdc, days: 0, payees, listing: { title: "Course notes", about: "" } });
  assert.equal((await fetch(address)).status, 404);
});
console.log(`Everything worked. Payment and access: ${bought.transaction}`);
