// A small buying agent, the kind that knows nothing about Meridio. It makes a throwaway Stellar account, gets test
// money, and pays for whatever is behind an x402 address with the standard x402 client.
//   pnpm run agent <sale link> [folder to save into]
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join, parse, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { testnet } from "@meridio/core";
import { Asset, BASE_FEE, Keypair, Operation, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from "@x402/core/http";
import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import type { Delivery } from "../src/x402.ts";

const NETWORK = "stellar:testnet";
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const UNITS = 10_000_000;

/** A new account with test USDC in it. The money comes from the same faucet the website uses. */
export async function newWallet(api: string): Promise<Keypair> {
  const wallet = Keypair.random();
  const server = new rpc.Server(testnet.rpcUrl);
  await fetch(`https://friendbot.stellar.org?addr=${wallet.publicKey()}`);
  // Unlike Meridio's smart accounts, an ordinary Stellar account has to say that it accepts USDC.
  const trust = new TransactionBuilder(await server.getAccount(wallet.publicKey()), { fee: String(Number(BASE_FEE) * 10), networkPassphrase: testnet.passphrase })
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .setTimeout(60)
    .build();
  trust.sign(wallet);
  await server.pollTransaction((await server.sendTransaction(trust)).hash);
  const answer = await fetch(`${api}/top-up/${wallet.publicKey()}`, { method: "POST" });
  if (!answer.ok) throw new Error(`The faucet answered ${answer.status}`);
  return wallet;
}

/** A fetch that pays when it's asked to, up to `most` dollars at a time. */
export const payingFetch = (wallet: Keypair, most: number): typeof fetch =>
  wrapFetchWithPaymentFromConfig(fetch, {
    schemes: [{ network: NETWORK, client: new ExactStellarScheme(createEd25519Signer(wallet.secret(), NETWORK)) }],
    spendControls: { maxAmountPerPayment: `$${most}`, allowedAssets: [{ network: NETWORK, asset: testnet.usdc, maxAmountPerPayment: String(most * UNITS) }] },
  }) as typeof fetch;

/** Different folders and previous purchases can contain files with the same name. */
export async function savePurchase(into: string, name: string, bytes: Uint8Array): Promise<string> {
  const file = basename(name);
  if (!file || file === "." || file === "..") throw new Error("Missing file name");
  const { name: stem, ext } = parse(file);
  for (let copy = 1; ; copy++) {
    const path = join(into, copy === 1 ? file : `${stem} (${copy})${ext}`);
    try {
      await writeFile(path, bytes, { flag: "wx" });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

async function main(link: string, into: string): Promise<void> {
  const json = { headers: { accept: "application/json" } };
  const asked = await fetch(link, json);
  const header = asked.headers.get("payment-required");
  if (asked.status !== 402 || !header) throw new Error(`Nothing to buy there. It answered ${asked.status}.`);
  const { resource, accepts } = decodePaymentRequiredHeader(header);
  console.log(`402 Payment required: ${resource.description}`);
  console.log(`Price: ${Number(accepts[0]!.amount) / UNITS} ${accepts[0]!.asset === testnet.usdc ? "USDC" : "XLM"}`);

  const wallet = await newWallet(new URL(resource.url).origin);
  console.log(`Paying from ${wallet.publicKey()}`);
  const bought = await payingFetch(wallet, 10)(link, json);
  const receipt = bought.headers.get("payment-response");
  if (!bought.ok) throw new Error(`The payment didn't work: ${receipt ? decodePaymentResponseHeader(receipt).errorReason : bought.status}`);
  const { files, transaction } = (await bought.json()) as Delivery;
  console.log(`Paid, and let in, in one transaction: ${testnet.explorer}/tx/${transaction}`);

  await mkdir(into, { recursive: true });
  for (const { name, url, sha256 } of files) {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error(`${name} isn't the file it should be`);
    const path = await savePurchase(into, name, bytes);
    console.log(`Saved ${path}, and its fingerprint matches`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [link, into = "bought"] = process.argv.slice(2);
  if (!link) throw new Error("Usage: pnpm run agent <sale link> [folder to save into]");
  await main(link, resolve(process.env.INIT_CWD ?? ".", into));
}
