import { Drive, isDriveError, type Me, type OwnerSigner, type Receipt, testnet } from "@meridio/core";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createDeviceStore } from "./store.ts";
import { type Connected, forgetWallet, loadSigner, rememberWallet, wasDismissed } from "./wallets/index.ts";

/** Secrets and the search library, kept encrypted in this browser. */
export const store = createDeviceStore();
export const network = {
  ...testnet,
  deployer: import.meta.env.VITE_DEPLOYER || testnet.deployer,
  keepers: import.meta.env.DEV ? ["/keepers/1", "/keepers/2", "/keepers/3"] : testnet.keepers,
};
const apiUrl = import.meta.env.VITE_API_URL ?? "/api";
export const drive = Drive.connect({ network, apiUrl, store });
/** Where a program buys something over x402. */
export const agentLink = (id: string): string => new URL(`${apiUrl}/x402/${id}`, location.origin).href;

/** Asks the passkey or wallet itself to approve, for what a signed-in device may not do. */
export const ownerSigner = (): Promise<OwnerSigner> => loadSigner(store);

const MAX_RECEIPTS = 50;
const TRY_AGAIN_MS = 4000;
/** Reading what this browser saved takes a moment. Much longer means another tab is holding on to it. */
const TOO_LONG_MS = 10_000;

/** Runs when somebody signs out, so nothing of theirs stays on the device. */
const onSignOut = new Set<() => Promise<void>>();
export const whenSignedOut = (clean: () => Promise<void>) => void onSignOut.add(clean);

interface App {
  /** `undefined` while this browser's session loads, `null` when signed out. */
  me: Me | null | undefined;
  /** Why the session hasn't loaded yet. It's tried again by itself. */
  waitingFor: unknown;
  receipts: Receipt[];
  /** Goes up whenever something changed anywhere, so screens know to read again. */
  changes: number;
  signIn(connect: () => Promise<Connected>): Promise<void>;
  claimName(name: string): Promise<void>;
  signOut(): Promise<void>;
  changed(): void;
}

const AppContext = createContext<App | undefined>(undefined);

export function AppProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>();
  const [waitingFor, setWaitingFor] = useState<unknown>();
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [changes, setChanges] = useState(0);
  const changed = useCallback(() => setChanges((n) => n + 1), []);

  // A bad connection doesn't mean signed out, so the session is kept and tried again.
  useEffect(() => {
    let retry: ReturnType<typeof setTimeout> | undefined;
    const held = setTimeout(() => setWaitingFor(new Error("Another Meridio tab may be holding your sign-in. Close the other Meridio tabs, then reload this one.")), TOO_LONG_MS);
    const restore = () =>
      drive
        .restore()
        .finally(() => clearTimeout(held))
        .then(setMe, (error: unknown) => {
          if (!willPass(error)) return setMe(null);
          setWaitingFor(error);
          retry = setTimeout(restore, TRY_AGAIN_MS);
        });
    void restore();
    return () => {
      clearTimeout(held);
      clearTimeout(retry);
    };
  }, []);
  useEffect(
    () =>
      drive.onReceipt((receipt) => {
        setReceipts((all) => [receipt, ...all.filter((other) => other.id !== receipt.id)].slice(0, MAX_RECEIPTS));
        if (receipt.state !== "working") changed();
      }),
    [changed],
  );

  const app = useMemo<App>(
    () => ({
      me,
      waitingFor,
      receipts,
      changes,
      changed,
      async signIn(connect) {
        const { key, saved } = await connect();
        const person = await drive.signIn(key);
        await rememberWallet(store, saved);
        setMe(person);
      },
      claimName: async (name) => setMe(await drive.claimName(name)),
      async signOut() {
        await drive.signOut();
        await Promise.all([forgetWallet(store), ...[...onSignOut].map((clean) => clean())]);
        loaded.clear();
        setReceipts([]);
        setMe(null);
      },
    }),
    [me, waitingFor, receipts, changes, changed],
  );
  return <AppContext value={app}>{children}</AppContext>;
}

export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error("useApp needs an AppProvider above it");
  return app;
}

/** What was read last, in memory only. Going back to a folder shows it at once while it's read again. */
const loaded = new Map<string, unknown>();

export interface Loaded<T> {
  data: T | undefined;
  error: unknown;
}

const willPass = (error: unknown): boolean => isDriveError(error) && (error.code === "offline" || error.code === "unavailable");

/** Reads something, again after every change, and again by itself after a bad connection. `name` says what is being read, or `null` for nothing yet. */
export function useLoad<T>(name: string | null, load: () => Promise<T>): Loaded<T> {
  const { changes } = useApp();
  const [result, setResult] = useState<{ name: string | null; error: unknown }>({ name: null, error: undefined });
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    if (name === null) return;
    let current = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = () =>
      latest.current().then(
        (data) => {
          // A response from an old screen must not refill the cache after sign-out.
          if (!current) return;
          loaded.set(name, data);
          setResult({ name, error: undefined });
        },
        (error: unknown) => {
          if (!current) return;
          if (isDriveError(error) && (error.code === "no-access" || error.code === "not-found")) loaded.delete(name);
          setResult({ name, error });
          if (willPass(error)) retry = setTimeout(read, TRY_AGAIN_MS);
        },
      );
    void read();
    return () => {
      current = false;
      clearTimeout(retry);
    };
  }, [name, changes]);
  return { data: name === null ? undefined : (loaded.get(name) as T | undefined), error: result.name === name ? result.error : undefined };
}

/** Reads again when somebody else changes one of these folders, or shares something new. */
export function useLive(folders: string[]): void {
  const { changed, me } = useApp();
  const list = folders.join(",");
  const signedIn = Boolean(me?.name);
  useEffect(() => (signedIn ? drive.live(list ? list.split(",") : [], changed) : undefined), [list, signedIn, changed]);
}

/** Runs one action at a time and keeps what went wrong, unless the person simply closed the prompt. */
export function useAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const run = useCallback(async (action: () => Promise<unknown>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
      return true;
    } catch (problem) {
      if (!wasDismissed(problem)) setError(problem);
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}
