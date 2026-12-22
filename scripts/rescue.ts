// Opens a backup without Meridio: pnpm rescue <backup.car> [folder to write to]
// It asks for the recovery key. Stellar is asked only to say whether the backup is the newest there is.
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Chain, fromHex, type RescuedFile, rescue, testnet } from "../packages/core/src/index.ts";

const [from, to = "rescued"] = process.argv.slice(2);
if (!from) throw new Error("Usage: pnpm rescue <backup.car> [folder to write to]");
const here = process.env.INIT_CWD ?? process.cwd();
process.stdout.write("Recovery key: ");
const input = createInterface({ input: process.stdin });
const [line] = (await once(input, "line")) as [string];
input.close();

const { files, folders, locked } = await rescue(new Uint8Array(await readFile(resolve(here, from))), line.trim().toLowerCase());
const taken = new Set<string>();
for (const file of files) {
  const path = resolve(here, to, placeFor(file));
  await mkdir(join(path, ".."), { recursive: true });
  // "wx" never writes over something that's already there.
  await writeFile(path, new Uint8Array(await (await file.load()).arrayBuffer()), { flag: "wx" });
  console.log(`✓ ${path}`);
}
console.log(`${files.length} files opened with the recovery key alone.`);
for (const path of locked) console.log(`✗ ${path.join("/")} is locked with somebody else's key, so it was left out.`);

const chain = new Chain(testnet);
const versions = await Promise.all(folders.map(async ({ id, version }) => (await chain.drive("view", { id: fromHex(id, 32), who: testnet.drive })).folder.version === version)).catch(() => undefined);
if (!versions) console.log("Stellar couldn't be reached, so there may be newer versions than these.");
else if (versions.every(Boolean)) console.log("Stellar confirms that this is the newest version of everything.");
else console.log(`${versions.filter((newest) => !newest).length} folders changed on Stellar after this backup was made.`);

/** Names come from inside the drive, so they mustn't lead out of the folder or onto each other. */
function placeFor({ path, name }: RescuedFile): string {
  const [last, ...above] = [name, ...path.toReversed()].map((part) => part.replace(/[/\\\0]/g, "_").replace(/^\.+$/, "_") || "_");
  const folder = join(...above.reverse(), ".");
  let place = join(folder, last!);
  for (let copy = 2; taken.has(place.toLowerCase()); copy++) place = join(folder, `${copy} ${last}`);
  taken.add(place.toLowerCase());
  return place;
}
