import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { type Blocks, boxKeys, type Bytes, openPass, passAddress, random, sha256, toHex } from "../src/index.ts";
import { makePass, passesIn, readLabel, readLinkNote, readPass } from "../src/client/passes.ts";

function memory(): Blocks {
  const kept = new Map<string, Bytes>();
  return {
    put: async (block) => {
      const hash = await sha256(block);
      kept.set(toHex(hash), block);
      return hash;
    },
    get: async (hash) => kept.get(toHex(hash))!,
  };
}

const about = { half: "half", name: "Taxes", kind: "folder" as const };
const grant = (note: Bytes) => ({ role: 1, from: 0n, until: null, note });

test("Stellar accepts what a pass signs, for people and for links", () => {
  // Half of all keys need their sign flipped, so one person proves little.
  for (let i = 0; i < 16; i++) {
    const [seed, ana, message] = [random(32), boxKeys(random(32)), random(50)];
    for (const [pass, address] of [[openPass(seed, ana), passAddress(seed, ana.public)], [openPass(seed), passAddress(seed)]] as const) {
      assert.equal(pass.address, address);
      assert(Keypair.fromPublicKey(address).verify(Buffer.from(message), Buffer.from(pass.signing.sign(message))));
    }
  }
});

test("only the person a pass was made for can find and open it", async () => {
  const blocks = memory();
  const [owner, ana, stranger] = [boxKeys(random(32)), boxKeys(random(32)), boxKeys(random(32))];
  const pass = await makePass(blocks, { to: ana.public, label: "ANA", about, seenBy: [owner.public] });
  const other = await makePass(blocks, { to: stranger.public, label: "OTHER", about, seenBy: [owner.public] });
  const people = [[other.address, grant(other.note)], [pass.address, grant(pass.note)]] as never;
  const found = await passesIn(blocks, ana, people);
  assert.deepEqual(found.map(({ pass: { address }, about }) => [address, about]), [[pass.address, about]]);
  assert.deepEqual(await passesIn(blocks, owner, people), []);
  // Whoever made it knows the seed, and still can't sign or open anything as Ana.
  assert.notEqual(openPass(pass.seed, owner).address, pass.address);
  assert.notEqual(openPass(pass.seed).address, pass.address);
  // A note can't be passed off as another one's.
  assert.equal(await readPass(ana, await blocks.get(pass.note), other.address), undefined);
});

test("a note looks the same whoever it's for, and names nobody", async () => {
  const blocks = memory();
  const [owner, ana] = [boxKeys(random(32)), boxKeys(random(32))];
  const person = await makePass(blocks, { to: ana.public, label: `C${"A".repeat(55)}`, about, seenBy: [owner.public] });
  const link = await makePass(blocks, { label: "link", about: { ...about, name: "A much longer name than the other one has" }, seenBy: [owner.public] });
  const [one, two] = await Promise.all([blocks.get(person.note), blocks.get(link.note)]);
  assert.equal(one.length, two.length);
  const text = new TextDecoder().decode(one);
  for (const secret of ["Taxes", "CAAAA", "half"]) assert.equal(text.includes(secret), false);
  assert.equal((await readLinkNote(openPass(link.seed), two)).name, "A much longer name than the other one has");
});

test("a label that makes no sense is the same as none", async () => {
  const blocks = memory();
  const owner = boxKeys(random(32));
  const labelled = async (label: string) => readLabel(owner, await blocks.get((await makePass(blocks, { label, about, seenBy: [boxKeys(random(32)).public, owner.public] })).note));
  const ana = `C${"A".repeat(55)}`;
  for (const label of [ana, "link", "shop"]) assert.equal(await labelled(label), label);
  assert.equal(await labelled("not an account"), undefined);
  for (const note of ["null", "{}", '{"labels":7}', '{"labels":[null]}', "nonsense"]) assert.equal(await readLabel(owner, new TextEncoder().encode(note)), undefined);
});
