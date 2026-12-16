import { ed25519 } from "@noble/curves/ed25519.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { StrKey } from "@stellar/stellar-sdk";
import { type BoxKeys, boxKeys } from "./boxes.ts";
import { type Bytes, concat, toHex, utf8 } from "./bytes.ts";
import { derive } from "./crypto.ts";

/** Everything that comes from a person's one secret, which their passkeys and wallets can always open again. */
export interface Identity {
  secret: Bytes;
  boxes: BoxKeys;
  /** My drive: the folder that lists all the others. */
  home: { id: Bytes; half: Bytes };
}

export function identityFrom(secret: Bytes): Identity {
  return {
    secret,
    boxes: boxKeys(derive(secret, "identity/boxes")),
    home: { id: derive(secret, "identity/home/id"), half: derive(secret, "identity/home/half") },
  };
}

const GUARD_CONTEXT = utf8("meridio");

/** The second signature on sensitive folders. It is slow to make, so it's only done when asked for. */
export function guardKey(identity: Identity): { public: Bytes; sign(message: Uint8Array): Bytes } {
  const keys = ml_dsa44.keygen(derive(identity.secret, "identity/guard"));
  return {
    public: new Uint8Array(keys.publicKey),
    sign: (message) => new Uint8Array(ml_dsa44.sign(message, keys.secretKey, { context: GUARD_CONTEXT })),
  };
}

/** A key that signs for an account. */
export interface SigningKey {
  secret: Bytes;
  public: Bytes;
  sign(message: Uint8Array): Bytes;
}

export function signingKey(secret: Bytes): SigningKey {
  return { secret, public: new Uint8Array(ed25519.getPublicKey(secret)), sign: (message) => new Uint8Array(ed25519.sign(message, secret)) };
}

/**
 * Stands for one person in one folder. Its address is new each time, so Stellar shows that somebody got in, and not
 * who. A link is a pass too. Its secret is in the link, where a person's pass also needs their own key.
 */
export interface Pass {
  address: string;
  signing: Pick<SigningKey, "public" | "sign">;
  boxes: BoxKeys;
  /** Opens what the note says about the folder. Whoever made the pass knows this key, but not the others. */
  note: Bytes;
}

const { Point } = ed25519;
const scalars = Point.Fn;
type EdPoint = ReturnType<typeof Point.fromBytes>;

/** The link's half of the address. A person's own key is added to it. */
const start = (seed: Bytes) => ed25519.utils.getExtendedPublicKey(derive(seed, "link/signing"));

/** Where whoever opens this seed will show up on Stellar. `to` is their box key, or nothing for a link. */
export function passAddress(seed: Bytes, to?: Uint8Array): string {
  const { point } = start(seed);
  return addressOf(to ? point.add(signingPoint(to)) : point);
}

export function openPass(seed: Bytes, mine?: BoxKeys): Pass {
  const { point, scalar } = start(seed);
  if (!mine) return passFrom(seed, seed, point, scalar);
  const own = signingScalar(mine);
  // From here on everything also depends on a key that whoever made the pass doesn't have.
  return passFrom(seed, derive(concat(mine.x, seed), "pass"), point.add(signingPoint(mine.public)), scalars.add(scalar, own));
}

function passFrom(seed: Bytes, secret: Bytes, point: EdPoint, scalar: bigint): Pass {
  const key = new Uint8Array(point.toBytes());
  return {
    address: addressOf(point),
    signing: { public: key, sign: (message) => signWith(scalar, derive(secret, "pass/nonce"), key, message) },
    boxes: boxKeys(derive(secret, "link/boxes")),
    note: derive(seed, "link/note"),
  };
}

const addressOf = (point: EdPoint): string => StrKey.encodeEd25519PublicKey(new Uint8Array(point.toBytes()));

/** Ordinary Ed25519, except that the key is a number instead of a seed. `nonce` must stay as secret as the key. */
function signWith(scalar: bigint, nonce: Bytes, key: Bytes, message: Uint8Array): Bytes {
  const number = (...parts: Uint8Array[]) => scalars.create(littleEndian(sha512(concat(...parts))));
  const r = number(nonce, message);
  const R = new Uint8Array(Point.BASE.multiply(r).toBytes());
  return concat(R, scalars.toBytes(scalars.add(r, scalars.mul(number(R, key, message), scalar))));
}

const littleEndian = (bytes: Uint8Array): bigint => BigInt(`0x${toHex(bytes.slice().reverse())}`);

// A box key and a signing key live on the same curve, written in two ways. The X25519 way leaves out one sign, so both
// sides pick the point whose sign is 0, as Signal's XEdDSA does. That's why people need no extra public key for this.

const P = 2n ** 255n - 19n;
const X = 32;

function signingPoint(box: Uint8Array): EdPoint {
  return Point.fromBytes(ed25519FromX(box.slice(0, X)));
}

/** y = (u - 1) / (u + 1) */
function ed25519FromX(x: Uint8Array): Uint8Array {
  const field = Point.Fp;
  const u = field.create(littleEndian(x) % 2n ** 255n);
  if (u + 1n === P) throw new Error("Not a box key");
  return field.toBytes(field.div(field.sub(u, 1n), field.add(u, 1n)));
}

function signingScalar({ x }: BoxKeys): bigint {
  const clamped = x.slice();
  clamped[0]! &= 248;
  clamped[31] = (clamped[31]! & 127) | 64;
  const scalar = scalars.create(littleEndian(clamped));
  const isNegative = (Point.BASE.multiply(scalar).toBytes()[31]! & 128) !== 0;
  return isNegative ? scalars.neg(scalar) : scalar;
}

/** What a pass signs, to prove which box key belongs to it. */
export const passMessage = (boxes: Uint8Array): Bytes => concat(utf8("Meridio pass box key "), boxes);
