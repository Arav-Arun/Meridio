// Checks what the README claims against Stellar itself. It needs no keys and no account, and trusts none of our servers.
//   pnpm verify               the published contracts and the transactions in the README
//   pnpm verify <folder id>   also one folder: its rules, its history and its document
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Chain, fetchBlock, fromHex, readEnvelope, RemoteBlocks, Role, sha256, sharingOf, testnet, toCid, toHex, viewAs, whoHas } from "../packages/core/src/index.ts";

/** Only for fetching a folder's encrypted document. What comes back is checked against Stellar. */
const API = process.env.API ?? "https://meridio-api.fly.dev";
const HORIZON = "https://horizon-testnet.stellar.org";
const root = fileURLToPath(new URL("..", import.meta.url));
let failed = false;

function check(claim: string, holds: boolean): void {
  console.log(`${holds ? "✓" : "✗"} ${claim}`);
  failed ||= !holds;
}

/** Builds the contracts from this checkout and compares them, byte for byte, with the code that runs on Stellar. */
async function contracts(): Promise<void> {
  execFileSync("stellar", ["contract", "build", "--locked"], { cwd: `${root}contracts`, stdio: "ignore" });
  const { rpc } = new Chain(testnet);
  const built = (name: string) => new Uint8Array(readFileSync(`${root}contracts/target/wasm32v1-none/release/meridio_${name}.wasm`));
  for (const [name, address] of [["drive", testnet.drive], ["directory", testnet.directory]] as const) {
    const running = await rpc.getContractWasmByContractId(address);
    check(`The ${name} contract on Stellar is the code in this repository`, toHex(await sha256(new Uint8Array(running))) === toHex(await sha256(built(name))));
  }
  check("So is the account contract", toHex(await sha256(built("account"))) === testnet.accountCode);
}

async function transactions(): Promise<void> {
  const readme = readFileSync(`${root}README.md`, "utf8");
  for (const [, claim, hash] of readme.matchAll(/\[([^\]]+)\]\(https:\/\/stellar\.expert\/explorer\/testnet\/tx\/([0-9a-f]{64})\)/g)) {
    const answer = (await (await fetch(`${HORIZON}/transactions/${hash}`)).json()) as { successful?: boolean };
    check(`Happened on Stellar: ${claim}`, answer.successful === true);
  }
}

async function folder(id: string): Promise<void> {
  const reader = { chain: new Chain(testnet) };
  const [{ folder: { content, version, entries }, owner }, { people }] = await Promise.all([viewAs(reader, id, testnet.drive), sharingOf(reader, id)]);
  console.log(`\nFolder ${id}\n  Owner ${owner}, version ${version}, ${entries} entries in its history`);
  for (const [who, { until }] of people) {
    const { role } = (await viewAs(reader, id, who)).access;
    console.log(`  ${who} ${role === Role.None ? "can't open it" : "can open it"}, ${until === null ? "with no end date" : `until ${new Date(Number(until) * 1000).toISOString()}`}`);
  }
  check("Nobody is let in under an account of their own", people.every(([who]) => who.startsWith("G")));
  const name = new Uint8Array(content);
  const envelope = await readEnvelope(new RemoteBlocks(API), name, id);
  check(`Its document, ${toCid(name)}, matches the hash on Stellar`, envelope.version === version);
  const keepers: string[] = [];
  for (const url of await whoHas(name)) if (await fetchBlock(url, name)) keepers.push(new URL(url).host);
  console.log(keepers.length > 0 ? `✓ Anyone can fetch it without our server, from ${keepers.join(" and ")}` : "– Nobody else serves it yet. New ones can take an hour");
}

await contracts();
await transactions();
const [id] = process.argv.slice(2);
if (id) await folder(toHex(fromHex(id, 32)));
process.exitCode = failed ? 1 : 0;
