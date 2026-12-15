import assert from "node:assert/strict";
import { test } from "node:test";
import { Address, Asset, hash, Keypair, Networks, scValToNative, xdr } from "@stellar/stellar-sdk";
import { boxKeys, openFrom, sealTo } from "../src/crypto.ts";
import { lockContent, lockedSize, paddedSize, PIECE, unlockContent } from "../src/content.ts";
import { readEnvelope, writeEnvelope } from "../src/envelope.ts";
import { passKeys, passLink, readPass } from "../src/pass.ts";
import { encodeRules, type Rules } from "../src/rules.ts";
import { decodeAddress } from "../src/xdr.ts";
import { passkeySignature, payment, permit, transfer } from "../src/account.ts";
import { testnet } from "../src/networks.ts";
import { concat, random, sha256, toHex, utf8 } from "../src/bytes.ts";
import { dealId, encodeTerms, type Terms } from "../src/deal.ts";

const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const big = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + (i >> 11)) & 255);

test("files survive locking at every awkward size", async () => {
  for (const size of [0, 1, 65_536, 65_537, PIECE - 1, PIECE, PIECE + 1, 3 * PIECE + 5]) {
    const plain = big(size);
    const { key, blob } = await lockContent(new Blob([plain]));
    assert.equal(blob.size, lockedSize(size));
    assert.equal(toHex(await bytesOf(await unlockContent(blob.stream(), key, size))), toHex(plain));
  }
});

test("damaged files never open", async () => {
  const size = 2 * PIECE + 9;
  const { key, blob } = await lockContent(new Blob([big(size)]));
  const raw = await bytesOf(blob);
  const step = PIECE + 16;
  const flipped = raw.slice();
  flipped[step + 3]! ^= 1;
  const swapped = concat(raw.slice(step, 2 * step), raw.slice(0, step), raw.slice(2 * step));
  for (const bad of [flipped, swapped, raw.slice(0, 2 * step), raw.slice(0, -1), raw.slice(step), concat(raw, random(40))]) {
    await assert.rejects(unlockContent(new Blob([bad]).stream(), key, size));
  }
  await assert.rejects(unlockContent(blob.stream(), random(32), size));
});

test("sizes are rounded so they say little about the file", () => {
  assert.equal(paddedSize(1), paddedSize(60_000));
  for (let n = 70_000; n < 90_000_000; n = Math.ceil(n * 1.37)) {
    const p = paddedSize(n);
    assert.ok(p >= n && p <= n * 1.12, `${n} → ${p}`);
  }
});

test("a pass survives being a link, a code or bare text", () => {
  const pass = passKeys();
  const link = passLink("https://example.com", pass.secret);
  for (const text of [link, link.split("#")[1]!, ` ${link}\n`]) assert.equal(toHex(readPass(text).claim.public), toHex(pass.claim.public));
  for (const bad of ["", "https://example.com", link.slice(0, -1), `${link}A`]) assert.throws(() => readPass(bad));
});

test("the file key needs both halves", async () => {
  const pass = passKeys();
  const [halfB, fileKey] = [random(32), random(32)];
  const about = { files: [{ name: "passport.pdf", size: 5, type: "application/pdf" }], note: "Hi" };
  const bytes = await writeEnvelope(pass, halfB, "blob-1", fileKey, about);
  assert.ok(!new TextDecoder().decode(bytes).includes("passport"));
  const envelope = await readEnvelope(pass, bytes);
  assert.deepEqual(envelope.about, about);
  assert.equal(toHex(await envelope.fileKey(halfB)), toHex(fileKey));
  await assert.rejects(envelope.fileKey(random(32)), "Half A alone must fail");
  await assert.rejects(readEnvelope(passKeys(), bytes), "Half B alone must fail");
});

test("boxes open only for the intended device", async () => {
  const [me, other] = [boxKeys(), boxKeys()];
  const sealed = await sealTo(me.public, utf8("half"));
  assert.equal(new TextDecoder().decode(await openFrom(me, sealed)), "half");
  await assert.rejects(openFrom(other, sealed));
});

test("our Stellar encoding matches the official SDK", () => {
  const sc = xdr.ScVal;
  const entry = (k: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: sc.scvSymbol(k), val });
  const token = Asset.native().contractId(Networks.TESTNET);
  for (const price of [undefined, 1n, 25_0000000n, (1n << 70n) + 3n]) {
    const seller = Keypair.random().publicKey();
    const rules: Rules = { content: random(32), creator: random(32), endsAt: 1_800_000_123, lock: random(32), opensLeft: 7 };
    if (price) rules.sale = { price, seller, token };
    const sale = price
      ? [
          sc.scvSymbol("Sale"),
          sc.scvMap([
            entry("price", sc.scvI128(new xdr.Int128Parts({ hi: price >> 64n, lo: price & ((1n << 64n) - 1n) } as never))),
            entry("seller", new Address(seller).toScVal()),
            entry("token", new Address(token).toScVal()),
          ]),
        ]
      : [sc.scvSymbol("Free")];
    const official = sc.scvMap([
      entry("content", sc.scvBytes(rules.content as never)),
      entry("creator", sc.scvBytes(rules.creator as never)),
      entry("ends_at", sc.scvU64(BigInt(rules.endsAt) as never)),
      entry("lock", sc.scvBytes(rules.lock as never)),
      entry("opens_left", sc.scvU32(rules.opensLeft)),
      entry("terms", sc.scvVec(sale)),
    ]);
    assert.equal(toHex(encodeRules(rules)), toHex(new Uint8Array(official.toXDR() as never)));
  }
});

test("mistyped Stellar addresses are refused", () => {
  const good = Keypair.random().publicKey();
  assert.equal(decodeAddress(good).length, 32);
  const swapped = good.slice(0, 20) + (good[20] === "A" ? "B" : "A") + good.slice(21);
  for (const bad of [swapped, good.slice(0, -1), good.toLowerCase(), "", "M" + good.slice(1)]) assert.throws(() => decodeAddress(bad));
});

test("payment permissions match the official SDK", async () => {
  const buyer = testnet.contract;
  const seller = Keypair.random().publicKey();
  const [id, reader, passSig] = [random(32), random(32), random(64)];
  for (const call of [
    payment(testnet, { id, reader, passSig, buyer, price: 25_0000000n }),
    transfer(testnet, buyer, seller, (1n << 70n) + 3n),
  ]) {
    let asked: Uint8Array | undefined;
    const sign = async (payload: Uint8Array) => {
      asked = payload;
      return passkeySignature(random(37), utf8("{}"), derSignature(1n, 2n));
    };
    const text = await permit(testnet, { address: buyer, sign }, call, 1234);
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(text, "base64");
    assert.equal(entry.toXDR("base64"), text, "nothing is left over");

    const { credentials, rootInvocation: invocation } = entry;
    assert.ok(credentials.type === "sorobanCredentialsAddressV2");
    const { address, nonce, signatureExpirationLedger, signature } = credentials.addressV2;
    assert.equal(Address.fromScAddress(address).toString(), buyer);
    const networkId = new Uint8Array(hash(utf8(testnet.passphrase) as never));
    const preimage = xdr.HashIdPreimage.envelopeTypeSorobanAuthorizationWithAddress(
      new xdr.HashIdPreimageSorobanAuthorizationWithAddress({ networkId, nonce, signatureExpirationLedger, address, invocation }),
    );
    assert.equal(toHex(asked!), toHex(new Uint8Array(hash(preimage.toXDR() as never))));
    assert.deepEqual(Object.keys(scValToNative(signature)), ["authenticator_data", "client_data_json", "signature"]);
  }
});

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** Encodes r and s the way browsers return them. */
function derSignature(r: bigint, s: bigint): Uint8Array {
  const integer = (n: bigint) => {
    let hex = n.toString(16);
    if (hex.length % 2) hex = `0${hex}`;
    if (parseInt(hex.slice(0, 2), 16) > 127) hex = `00${hex}`;
    return [2, hex.length / 2, ...Buffer.from(hex, "hex")];
  };
  const body = [...integer(r), ...integer(s)];
  return Uint8Array.from([0x30, body.length, ...body]);
}

test("passkey signatures become the form Stellar accepts", () => {
  const read = (r: bigint, s: bigint) => {
    const encoded = passkeySignature(random(37), utf8("{}"), derSignature(r, s));
    return toHex(scValToNative(xdr.ScVal.fromXDR(Buffer.from(encoded))).signature);
  };
  const hex = (n: bigint) => n.toString(16).padStart(64, "0");
  assert.equal(read(1n, 2n), hex(1n) + hex(2n), "short numbers are padded");
  assert.equal(read(N - 5n, 7n), hex(N - 5n) + hex(7n), "a leading zero byte is dropped");
  assert.equal(read(9n, N - 3n), hex(9n) + hex(3n), "Stellar only takes the lower of the two valid values");
});

test("deal terms are encoded exactly as Stellar would", async () => {
  const maker = Keypair.random().publicKey();
  const terms: Terms = { agreement: random(32), deposit: 0n, lasts: 86_400, maker, review: 3_600, signBy: 1_800_000_000, stages: [1n, 2n ** 70n], token: testnet.token };
  const bytes = encodeTerms(terms);
  const decoded = xdr.ScVal.fromXDR(bytes as never);
  assert.equal(toHex(new Uint8Array(decoded.toXDR())), toHex(bytes));
  const { agreement, ...rest } = scValToNative(decoded) as Record<string, unknown> & { agreement: Uint8Array };
  assert.equal(toHex(new Uint8Array(agreement)), toHex(terms.agreement));
  assert.deepEqual(rest, { deposit: 0n, lasts: 86_400n, maker, review: 3_600n, sign_by: 1_800_000_000n, stages: [1n, 2n ** 70n], token: testnet.token });
  assert.equal(toHex(await dealId(terms)), toHex(await sha256(bytes)));
  assert.notEqual(toHex(await dealId({ ...terms, deposit: 1n })), toHex(await dealId(terms)));
});
