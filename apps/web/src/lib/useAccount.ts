import { useCallback, useEffect, useState } from "react";
import { createAccount, findAccount, type MyAccount, savedAccount, wasDismissed } from "./passkey.ts";
import { explain } from "./words.ts";

/** This device's balance. `undefined` while it loads, `null` when there isn't one yet. */
export function useAccount() {
  const [account, setAccount] = useState<MyAccount | null>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  const refresh = useCallback(() => savedAccount().then((found) => setAccount(found ?? null)), []);
  useEffect(() => void refresh().catch((error: unknown) => setProblem(explain(error))), [refresh]);

  /** Runs one action at a time, and says what went wrong unless the person simply closed the prompt. */
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setProblem(undefined);
    try {
      return await action();
    } catch (error) {
      if (!wasDismissed(error)) setProblem(explain(error));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);

  const adopt = async (get: () => Promise<MyAccount>) => {
    const mine = await run(get);
    if (mine) setAccount(mine);
    return mine;
  };

  return {
    account,
    busy,
    problem,
    run,
    create: () => adopt(createAccount),
    find: () => adopt(findAccount),
    setBalance: (balance: bigint) => setAccount((now) => now && { ...now, balance }),
  };
}

export type UseAccount = ReturnType<typeof useAccount>;
