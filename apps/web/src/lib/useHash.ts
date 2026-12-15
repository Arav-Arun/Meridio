import { useSyncExternalStore } from "react";

const subscribe = (changed: () => void) => {
  addEventListener("hashchange", changed);
  return () => removeEventListener("hashchange", changed);
};

/** The part of the address after `#`. Browsers keep it on the device. */
export const useHash = (): string => useSyncExternalStore(subscribe, () => location.hash.slice(1));
