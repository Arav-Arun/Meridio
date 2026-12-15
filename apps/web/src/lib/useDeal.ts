import { type Deal, MeridioError } from "@meridio/core";
import { useEffect, useState } from "react";
import { meridio } from "./meridio.ts";
import { explain } from "./words.ts";

const RETRY = 3000;

/** Follows a deal. The screen updates by itself whenever either side does something. */
export function useDeal(secret: string) {
  const [deal, setDeal] = useState<Deal>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    const stop = new AbortController();
    setDeal(undefined);
    setProblem(undefined);
    const follow = async () => {
      for (let version: number | undefined; !stop.signal.aborted; ) {
        try {
          const latest = await meridio.deals.look(secret, version, stop.signal);
          version = latest.version;
          setDeal(latest);
          setProblem(undefined);
        } catch (error) {
          if (stop.signal.aborted) return;
          const broken = error instanceof Error && /isn't a Meridio pass/.test(error.message);
          setProblem(broken ? "This link is incomplete. Copy the whole link, or scan the code again." : explain(error));
          if (broken || (error instanceof MeridioError && error.code === "not-found")) return;
          await new Promise((resolve) => setTimeout(resolve, RETRY));
        }
      }
    };
    void follow();
    return () => stop.abort();
  }, [secret]);

  return { deal, problem };
}
