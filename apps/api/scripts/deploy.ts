// Builds the contracts, puts them on testnet and records where they are in packages/core/src/networks.ts.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const contracts = fileURLToPath(new URL("../../../contracts/", import.meta.url));
const networks = new URL("../../../packages/core/src/networks.ts", import.meta.url);
const payer = process.env.RELAYER_SECRETS?.split(",")[0];
if (!payer) throw new Error("Run the setup script first.");

// The key goes through the environment, so it never shows up in the process list.
const stellar = (...args: string[]) =>
  execFileSync("stellar", args, { cwd: contracts, encoding: "utf8", env: { ...process.env, STELLAR_ACCOUNT: payer } }).trim();

stellar("contract", "build");
const built = (name: string) => ["--network", "testnet", "--wasm", `target/wasm32v1-none/release/meridio_${name}.wasm`];
const deploy = (name: string) => stellar("contract", "deploy", ...built(name));
const upload = (name: string) => stellar("contract", "upload", ...built(name));

/** What each contract is called in networks.ts, and how it gets onto Stellar. */
const targets = {
  pass: { field: "contract", publish: deploy, looks: /^C[A-Z2-7]{55}$/ },
  deal: { field: "deals", publish: deploy, looks: /^C[A-Z2-7]{55}$/ },
  account: { field: "accountCode", publish: upload, looks: /^[0-9a-f]{64}$/ },
};

// Name the ones to replace, such as `deploy deal`. Without names, all of them are.
const names = process.argv.slice(2);
for (const [name, { field, publish, looks }] of Object.entries(targets)) {
  if (names.length > 0 && !names.includes(name)) continue;
  const result = publish(name);
  if (!looks.test(result)) throw new Error(`Unexpected output for ${name}: ${result}`);
  const source = readFileSync(networks, "utf8");
  writeFileSync(networks, source.replace(new RegExp(`${field}: "[^"]*"`), `${field}: "${result}"`));
  console.log(`${name}: ${result}`);
}
