import { type Bytes, fromHex, random, same, sha256, toHex } from "../bytes.ts";
import { RemoteBlocks } from "../blocks.ts";
import { accountInterface, authorize, type Call, Chain, directoryInterface, driveInterface, passProof, type Signer } from "../chain.ts";
import type { ChildRecord, Halves } from "../document.ts";
import type { Owner } from "../generated/account.ts";
import type { Methods } from "../generated/drive.ts";
import { type Identity, identityFrom, type SigningKey, signingKey } from "../identity.ts";
import type { Network } from "../networks.ts";
import { sameOwner, signedBy } from "../owners.ts";
import { Api } from "./api.ts";
import { DriveError } from "./errors.ts";
import { Feed } from "./feed.ts";
import { type Actor, Keepers } from "./keepers.ts";
import { findAccount } from "./owners.ts";
import type { Held } from "./passes.ts";
import { Receipts } from "./receipts.ts";
import type { DeviceStore, Me, OwnerKey, OwnerSigner, Person } from "./types.ts";

const DAY = 24 * 60 * 60;
const DEVICE_DAYS = 30;
/** The directory's error number, from contracts/directory/src/lib.rs. */
const NAME_TAKEN = 2;
/** Accounts belong to one set of contracts, so a session from another set is never picked up. */
const savedAs = (ctx: Context) => `session:${ctx.chain.network.drive}`;

export interface Settings {
  network: Network;
  apiUrl: string;
  store: DeviceStore;
}

/** The signed-in person. */
export interface Session extends Me {
  identity: Identity;
  device: SigningKey;
}

interface Saved extends Me {
  secret: string;
  device: string;
}

/** What every part of the client shares: the connections, who is signed in, and how calls are signed and sent. */
export class Context {
  readonly chain: Chain;
  readonly api: Api;
  readonly blocks: RemoteBlocks;
  readonly keepers: Keepers;
  readonly feed = new Feed(this);
  readonly receipts = new Receipts();
  readonly store: DeviceStore;
  /** Half A of every folder seen so far. */
  readonly halves = new Map<string, Bytes>();
  /** What the keepers gave for each key, so they're asked only once. */
  readonly keeperHalves = new Map<string, Promise<Halves>>();
  /** Passes others gave this person, by folder. */
  readonly passes = new Map<string, Held[]>();
  /** Who this person is in each folder. */
  readonly actors = new Map<string, Promise<Actor>>();
  /** Who each pass was made for, as far as this person may know. */
  readonly labels = new Map<string, Promise<string | undefined>>();
  /** Passes that are already accounts on Stellar. */
  private readonly opened = new Set<string>();
  /** Folders picked for single files that don't have one on Stellar yet. */
  readonly planned = new Map<string, ChildRecord>();
  private current: Session | null = null;
  private readonly people = new Map<string, Promise<Person>>();

  constructor({ network, apiUrl, store }: Settings) {
    this.chain = new Chain(network);
    this.api = new Api(apiUrl);
    this.blocks = new RemoteBlocks(apiUrl);
    this.keepers = new Keepers(network.keepers);
    this.store = store;
  }

  get session(): Session {
    if (!this.current) throw new DriveError("signed-out");
    return this.current;
  }

  get me(): Me | null {
    return this.current && publicPart(this.current);
  }

  begin(session: Session): Me {
    this.forget();
    this.halves.set(toHex(session.identity.home.id), session.identity.home.half);
    this.current = session;
    return publicPart(session);
  }

  end(): void {
    this.current = null;
    this.forget();
  }

  private forget(): void {
    this.feed.reset();
    for (const kept of [this.halves, this.keeperHalves, this.passes, this.actors, this.labels, this.planned]) kept.clear();
  }

  /** The same person and connections, but everything is signed with another key. */
  actingWith(device: SigningKey): Context {
    const other = Object.assign(Object.create(Context.prototype) as Context, this);
    other.current = { ...this.session, device };
    return other;
  }

  /** Signs with this device's key, which handles everyday work without a prompt. */
  send(call: Call): Promise<string> {
    const { account, device } = this.session;
    return this.sendAs({ account, sign: async (payload) => keyProof(device, payload) }, call);
  }

  /** Calls the drive as somebody's pass or as the person themselves. */
  async sendFrom<N extends keyof Methods>({ account, pass }: Actor, folder: string, method: N, args: Omit<Methods[N]["args"], "by">, says: string): Promise<string> {
    const call: Call = { contract: this.chain.network.drive, method, args: driveInterface.args(method, { by: account, ...args } as never), says };
    if (!pass) return this.send(call);
    if (!this.opened.has(account) && !(await this.chain.hasAccount(account))) await this.api.openAccount(account, folder);
    this.opened.add(account);
    return this.sendAs({ account, sign: async (payload) => passProof(pass, payload) }, call);
  }

  /** Asks a passkey or wallet to approve. `not` is an owner that may not be the one who does. */
  async sendAsOwner({ sign }: OwnerSigner, call: Call, { not, account = this.session.account }: { not?: Owner; account?: string } = {}): Promise<string> {
    const owners = await this.chain.account(account, "owners");
    const prove = async (payload: Bytes, says: string) => {
      const signed = await sign(payload, says);
      for (const [owner] of owners) {
        if (!(await signedBy(owner, signed, payload))) continue;
        if (not && sameOwner(owner, not)) throw new DriveError("in-use");
        return { tag: "Owner" as const, values: [{ owner, signed }] as const };
      }
      throw new DriveError("wrong-keys", "This isn't an owner of the account");
    };
    return this.sendAs({ account, sign: prove }, call);
  }

  async sendAs(signer: Signer, call: Call): Promise<string> {
    const permission = await authorize(this.chain.network, signer, call, await this.chain.ledger());
    return this.api.relay(call, [permission]);
  }

  person(account: string): Promise<Person> {
    let person = this.people.get(account);
    if (!person) {
      person = this.chain.directory("profile", { account }).then((profile) => ({ account, name: profile?.name ?? null }));
      person.catch(() => this.people.delete(account));
      this.people.set(account, person);
    }
    return person;
  }

  /** Somebody's public box key, checked against the fingerprint on Stellar. */
  async boxKey(account: string): Promise<Bytes> {
    const profile = await this.chain.directory("profile", { account });
    if (!profile) throw new DriveError("no-such-person", `${account} hasn't set up Meridio`);
    return this.blocks.get(new Uint8Array(profile.keys));
  }
}

const keyProof = (key: SigningKey, payload: Bytes) =>
  ({ tag: "Key", values: [{ key: key.public, signature: key.sign(payload) }] }) as const;

const publicPart = ({ account, name, owner }: Me): Me => ({ account, name, owner });

/** Signs in on this device. An owner approves once, and then this device's own key does the everyday work. */
export async function signIn(ctx: Context, key: OwnerKey): Promise<Me> {
  const { account: address, secret } = await findAccount(ctx, key);
  const device = signingKey(random(32));
  const until = BigInt(Math.floor(Date.now() / 1000) + DEVICE_DAYS * DAY);
  const isNew = !(await ctx.chain.exists(address));
  if (isNew) {
    if (!key.owner) throw new DriveError("not-found", "This passkey has no account here");
    // Nobody else can know a passkey made a moment ago, so its account can start with this device already in it.
    await ctx.api.createAccount(key.owner, key.owner.tag === "Passkey" ? { seed: key.origin.seed, device: device.public, until } : undefined);
  }
  // Somebody else made this account, so check that it really answers to this owner before trusting it.
  const [owners, keys] = await Promise.all([ctx.chain.account(address, "owners"), ctx.chain.account(address, "keys")]);
  const { owner } = key;
  if (owner && !owners.some(([one]) => sameOwner(one, owner))) throw new DriveError("wrong-keys", "This account has another owner");
  if (isNew && keys.some(([id]) => !same(id, device.public))) throw new DriveError("wrong-keys", "Somebody added a key of their own to this new account");

  const identity = identityFrom(secret);
  const profile = await ctx.chain.directory("profile", { account: address });
  if (profile && !same(profile.keys, await sha256(identity.boxes.public))) {
    throw new DriveError("wrong-keys", "This wallet gave different keys than last time");
  }
  if (!keys.some(([id]) => same(id, device.public))) await ctx.sendAsOwner(key, addDevice(address, device.public, until), { account: address });
  if ((await ctx.chain.codeOf(address)) !== ctx.chain.network.accountCode) throw new DriveError("wrong-keys", "This account runs somebody else's code");
  const me = ctx.begin({ account: address, name: profile?.name ?? null, owner: owner?.tag ?? "Passkey", identity, device });
  await save(ctx);
  return me;
}

const addDevice = (account: string, id: Bytes, until: bigint): Call => ({
  contract: account,
  method: "add_key",
  args: accountInterface.args("add_key", { id, key: { until, reach: { tag: "Device", values: undefined } } }),
  says: `Let this device open and manage my Meridio files for ${DEVICE_DAYS} days. It can't spend money or give folders away.`,
});

export async function restore(ctx: Context): Promise<Me | null> {
  const bytes = await ctx.store.get(savedAs(ctx));
  if (!bytes) return null;
  const { secret, device, ...me } = JSON.parse(new TextDecoder().decode(bytes)) as Saved;
  const signing = signingKey(fromHex(device, 32));
  const devices = await registeredDevices(ctx, me.account, signing.public);
  if (!devices.some((device) => device.current)) {
    await ctx.store.delete(savedAs(ctx));
    return null;
  }
  return ctx.begin({ ...me, identity: identityFrom(fromHex(secret, 32)), device: signing });
}

export interface Device {
  id: string;
  until: number;
  current: boolean;
}

async function registeredDevices(ctx: Context, account: string, current: Bytes): Promise<Device[]> {
  const keys = await ctx.chain.account(account, "keys");
  const now = BigInt(Math.floor(Date.now() / 1000));
  return keys
    .filter(([, key]) => key.reach.tag === "Device" && key.until > now)
    .map(([id, key]) => ({ id: toHex(id), until: Number(key.until), current: same(id, current) }))
    .sort((a, b) => Number(b.current) - Number(a.current) || b.until - a.until);
}

export function devices(ctx: Context): Promise<Device[]> {
  const { account, device } = ctx.session;
  return registeredDevices(ctx, account, device.public);
}

export async function revokeDevice(ctx: Context, owner: OwnerSigner, id: string): Promise<void> {
  const { account } = ctx.session;
  if (!(await devices(ctx)).some((device) => device.id === id && !device.current)) throw new DriveError("stale");
  await ctx.receipts.run("Revoke device key", async (report) => {
    const args = accountInterface.args("remove_key", { id: fromHex(id, 32) });
    const tx = await ctx.sendAsOwner(owner, {
      contract: account, method: "remove_key", args, says: `Remove device key ${id.slice(0, 8)} from my Meridio account.`,
    });
    report({ label: "Device key removed on Stellar", tx });
  });
}

export async function claimName(ctx: Context, name: string): Promise<Me> {
  const { account, identity } = ctx.session;
  const keys = await ctx.blocks.put(identity.boxes.public);
  await ctx.send({
    contract: ctx.chain.network.directory,
    method: "claim",
    args: directoryInterface.args("claim", { account, name, keys }),
    says: "Take a name on Meridio.",
  }).catch((error: unknown) => {
    // Somebody else was faster.
    throw error instanceof DriveError && error.contractCode === NAME_TAKEN ? new DriveError("name-taken") : error;
  });
  const me = ctx.begin({ ...ctx.session, name });
  await save(ctx);
  return me;
}

/** Ends this device's key on Stellar, then forgets everything kept here. */
export async function signOut(ctx: Context): Promise<void> {
  const { account, device } = ctx.session;
  const args = accountInterface.args("remove_key", { id: device.public });
  await ctx.send({ contract: account, method: "remove_key", args, says: "Sign this device out." }).catch(() => undefined);
  await ctx.feed.forget();
  await ctx.store.delete(savedAs(ctx));
  ctx.end();
}

async function save(ctx: Context): Promise<void> {
  const { identity, device, ...me } = ctx.session;
  const saved: Saved = { ...me, secret: toHex(identity.secret), device: toHex(device.secret) };
  await ctx.store.set(savedAs(ctx), new TextEncoder().encode(JSON.stringify(saved)));
}
