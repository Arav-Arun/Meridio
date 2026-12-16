// Builds the contracts, puts them on testnet, and writes what the apps need to know: where they are and their types.
//   pnpm run contracts           publish everything
//   pnpm run contracts types     only refresh the types
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const contracts = fileURLToPath(new URL("..", import.meta.url));
const core = fileURLToPath(new URL("../../packages/core/src/", import.meta.url));
const env = fileURLToPath(new URL("../../apps/api/.env", import.meta.url));
const wasm = (name: string) => `target/wasm32v1-none/release/meridio_${name}.wasm`;

/** About 90 days of five-second ledgers. */
const CODE_LASTS = (90 * 24 * 60 * 60) / 5;

/** The key goes through the environment, so it never shows up in the process list. */
const stellar = (args: string[], account?: string) =>
  execFileSync("stellar", args, {
    cwd: contracts,
    encoding: "utf8",
    env: { ...process.env, ...(account && { STELLAR_ACCOUNT: account }) },
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();

/** Keeps the types and the contract's own description from Stellar's generator, and drops its client. */
function writeTypes(name: string): void {
  const temporary = mkdtempSync(join(tmpdir(), "meridio-"));
  const dir = join(temporary, "bindings");
  stellar(["contract", "bindings", "typescript", "--wasm", wasm(name), "--output-dir", dir, "--overwrite"]);
  const source = readFileSync(join(dir, "src/index.ts"), "utf8");
  rmSync(temporary, { recursive: true });

  const [, body = ""] = source.split(/window\.Buffer = window\.Buffer \|\| Buffer;\n\}/);
  const [types = "", client = ""] = body.split("export interface Client {");
  const methods = [...client.matchAll(/^ {2}(\w+): \((?:\{[^}]*\}: (\{.*\}), )?options\?: MethodOptions\) => Promise<AssembledTransaction<(.*)>>$/gm)];
  const spec = /new ContractSpec\(\[([\s\S]*?)\]\)/.exec(client)?.[1];
  if (methods.length === 0 || !spec) throw new Error(`Couldn't read the generated types of ${name}`);

  const text = `${types}
export interface Methods {
${methods.map(([, method, args, result]) => `  ${method}: { args: ${args ?? "Record<string, never>"}; result: ${result!.replace(/^Result<(.*)>$/, "$1")} };`).join("\n")}
}

export const spec = [${spec}];
`
    .replace(/\/\*\*[\s\S]*?\*\/\n?/g, "")
    // Node runs these files as they are, and it can't run an enum.
    .replace(/export enum (\w+) \{([^}]*)\}/g, (_, type, values) => `export const ${type} = {${values.replace(/ = /g, ": ")}} as const;\nexport type ${type} = (typeof ${type})[keyof typeof ${type}];`)
    .replace(/\bBuffer\b/g, "Uint8Array")
    // The SDK really returns maps as lists of pairs, whatever its generated types say.
    .replace(/\bOption<(\w+)>/g, "$1 | null")
    .replace(/\bMap<(\w+), ([^<>]+)>/g, "[key: $1, value: $2][]")
    .replace(/\b[iu](32)\b/g, "number")
    .replace(/\b[iu](64|128)\b/g, "bigint")
    .replace(/\n{3,}/g, "\n\n");
  writeFileSync(join(core, `generated/${name}.ts`), `// Made by contracts/scripts/publish.ts. Don't edit.\n/* eslint-disable */\n${text.trim()}\n`);
}

function record(field: string, value: string, looks: RegExp): void {
  if (!looks.test(value)) throw new Error(`Unexpected answer for ${field}: ${value}`);
  const path = join(core, "networks.ts");
  writeFileSync(path, readFileSync(path, "utf8").replace(new RegExp(`${field}: "[^"]*"`), `${field}: "${value}"`));
  console.log(`${field}: ${value}`);
}

stellar(["contract", "build"]);
for (const name of ["account", "directory", "drive"]) writeTypes(name);
if (process.argv[2] !== "types") {
  const payer = /^RELAYER_SECRETS=([^,\n]+)/m.exec(readFileSync(env, "utf8"))?.[1];
  if (!payer) throw new Error("Run `pnpm run setup` first.");
  const onTestnet = (action: string, name: string) => stellar(["contract", action, "--network", "testnet", "--wasm", wasm(name)], payer);
  record("directory", onTestnet("deploy", "directory"), /^C[A-Z2-7]{55}$/);
  record("drive", onTestnet("deploy", "drive"), /^C[A-Z2-7]{55}$/);
  record("accountCode", onTestnet("upload", "account"), /^[0-9a-f]{64}$/);
  // People only pay to keep their own data alive, so the shared code is kept alive from here.
  for (const name of ["account", "directory", "drive"]) {
    stellar(["contract", "extend", "--network", "testnet", "--wasm", wasm(name), "--ledgers-to-extend", String(CODE_LASTS)], payer);
  }
}
