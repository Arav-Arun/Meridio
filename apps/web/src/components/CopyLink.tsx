import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

export function CopyLink({ link, quiet = false }: { link: string; quiet?: boolean }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setState("copied");
    } catch {
      setState("manual");
    }
  };
  if (state === "manual") return <label className="field manual">Select and copy your link
    <input readOnly value={link} onFocus={e => e.target.select()} autoFocus />
  </label>;
  return (
    <button type="button" className={quiet ? "button quiet" : "button"} onClick={copy} aria-live="polite">
      {state === "copied" ? <><Check size={17}/>Link copied</> : <><Copy size={17}/>Copy link</>}
    </button>
  );
}
