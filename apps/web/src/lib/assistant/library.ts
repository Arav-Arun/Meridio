import { Library } from "@meridio/assistant";
import type { Branch } from "@meridio/core";
import { useEffect, useState } from "react";
import { drive, store, useApp, whenSignedOut } from "../app.tsx";
import { readText } from "./extract.ts";
import { embed } from "./models.ts";

export const library = new Library(store, readText, embed);
whenSignedOut(() => library.forget());

/** Keeps the search library up to date while the command bar is in use. */
export function useLibrary() {
  const { changes } = useApp();
  const [branches, setBranches] = useState<Branch[]>();
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    let current = true;
    const refresh = async () => {
      const all = await drive.everything();
      if (!current) return;
      const reading = library.sync(all, drive.home, (left) => current && setUnread(left));
      // Names can be searched as soon as reading has begun.
      await Promise.race([reading, new Promise((resolve) => setTimeout(resolve, 50))]);
      if (current) setBranches(all);
      await reading;
    };
    refresh().catch((problem: unknown) => current && setError(problem));
    return () => void (current = false);
  }, [changes]);
  return { branches, unread, error };
}
