import { useEffect, useEffectEvent } from "react";

/** Access can expire without a live event. Recheck on wake and split waits longer than the browser timer limit. */
export function useExpiry(until: number | null | undefined, expire: () => void) {
  const onExpire = useEffectEvent(expire);
  useEffect(() => {
    if (until == null) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const left = until * 1000 - Date.now();
      if (left <= 0) {
        document.removeEventListener("visibilitychange", check);
        onExpire();
      } else {
        timer = setTimeout(check, Math.min(left, 2_147_483_647));
      }
    };
    document.addEventListener("visibilitychange", check);
    check();
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [until]);
}
