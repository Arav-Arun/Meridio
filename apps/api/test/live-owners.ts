// Checks on testnet that one account can have several owners, that each can do everything until it's removed, and that
// money can leave an account only when an owner says so. Needs a server that is already running (pnpm run dev).
import assert from "node:assert/strict";
import { toHex } from "@meridio/core";
import { Keypair } from "@stellar/stellar-sdk";
import { metamask, passkey, stellar } from "../../../packages/core/test/signers.ts";
import { API, connect, memory, network, refused, step, tag, text } from "./live-helpers.ts";

const [wallet, phone, fox] = [await stellar(), await passkey(), await metamask()];
const saved = memory();
const ana = connect(saved);

const folder = await step("Ana makes a drive with a Stellar wallet", async () => {
  await ana.signIn(wallet);
  await ana.claimName(`ana-${tag}`);
  const made = await ana.createFolder(ana.home, "Papers");
  await ana.upload(made.id, [text("Passport", "Passport.txt")]);
  await ana.topUp();
  return made;
});

await step("She links a passkey and MetaMask to it", async () => {
  // Anybody can have an empty account made for somebody else's wallet. That mustn't be in the way.
  const { tag: kind, values: [key] } = fox.owner!;
  const made = await fetch(`${API}/accounts`, { method: "POST", body: JSON.stringify({ kind, key: toHex(key) }), headers: { "content-type": "application/json" } });
  assert.equal(made.status, 201);
  await ana.linkOwner(wallet, phone);
  await ana.linkOwner(phone, fox);
  assert.deepEqual((await ana.owners()).map(({ owner }) => owner.tag).sort(), ["Ethereum", "Passkey", "Stellar"]);
  await assert.rejects(ana.linkOwner(wallet, fox), refused("already-linked"));
});

await step("Each opens the same drive on a new device, and can approve there", async () => {
  // A passkey that comes back can't say which key it is.
  const { owner: _, ...returning } = phone;
  for (const key of [returning, fox, wallet]) {
    const device = connect();
    assert.equal((await device.signIn(key)).account, ana.me!.account);
    const [passport] = (await device.page(folder.id)).files;
    assert.equal(await (await device.download(passport!)).text(), "Passport");
    // The deployer's account is the one ordinary Stellar account here that surely exists.
    await device.send(key, network.xlm, network.deployer, 10_000_000n);
  }
});

await step("A wallet that has a drive can't be linked, and a stranger can't approve", async () => {
  const [bobKey, thief] = [await metamask(), await stellar()];
  const bob = connect();
  await bob.signIn(bobKey);
  await bob.claimName(`bob-${tag}`);
  await assert.rejects(ana.linkOwner(wallet, bobKey), refused("has-own-drive"));
  await assert.rejects(ana.linkOwner(thief, await passkey()), refused("wrong-keys"));
  await assert.rejects(bob.linkOwner(bobKey, fox), refused("has-own-drive"));
});

await step("She loses MetaMask and removes it, which signs out her other devices", async () => {
  const stolen = memory();
  await connect(stolen).signIn(fox);
  const lost = (await ana.owners()).find(({ owner }) => owner.tag === "Ethereum")!;
  await assert.rejects(ana.removeOwner(fox, lost), refused("in-use"));
  await ana.removeOwner(phone, lost);
  assert.equal(await connect(stolen).restore(), null);
  assert.equal((await connect(saved).restore())?.account, ana.me!.account);
  assert.notEqual((await connect().signIn(fox)).account, ana.me!.account);
  await assert.rejects(ana.linkOwner(fox, await passkey()), refused("wrong-keys"));
});

await step("Money goes to a person or an address, and only with an owner's approval", async () => {
  const rahul = connect();
  await rahul.signIn(await passkey());
  await rahul.claimName(`rahul-${tag}`);
  const before = await ana.balance(network.usdc);
  await ana.send(phone, network.usdc, `@rahul-${tag}`, 15_000_000n);
  assert.equal(await rahul.balance(network.usdc), 15_000_000n);
  assert.equal(await ana.balance(network.usdc), before - 15_000_000n);
  const nobody = Keypair.random().publicKey();
  for (const token of [network.usdc, network.xlm]) await assert.rejects(ana.send(wallet, token, nobody, 1n), refused("cannot-receive"));
  await assert.rejects(ana.send(wallet, network.usdc, `rahul-${tag}`, before), refused("too-little"));
  await assert.rejects(ana.send(await stellar(), network.usdc, `rahul-${tag}`, 1n), refused("wrong-keys"));
});

await step("The wallet that made the account can be removed, and linked again", async () => {
  await ana.removeOwner(phone, (await ana.owners()).find(({ owner }) => owner.tag === "Stellar")!);
  await assert.rejects(connect().signIn(wallet), refused("wrong-keys"));
  await ana.linkOwner(phone, wallet);
  assert.equal((await connect().signIn(wallet)).account, ana.me!.account);
});

console.log("One account, several owners, and nobody else.");
