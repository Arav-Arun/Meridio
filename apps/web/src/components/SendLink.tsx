import { Copy, Share } from "lucide-react";
import { useMemo, useState } from "react";
import { encode } from "uqr";
import { cx } from "../lib/format.ts";
import { Button, inputClass } from "./ui.tsx";

export function CopyLink({ url, label = "Link" }: { url: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <input readOnly value={url} className={cx(inputClass, "min-w-0 bg-paper")} aria-label={label} onFocus={(event) => event.target.select()} />
      <Button className="shrink-0 whitespace-nowrap" aria-label={copied ? "Copied" : `Copy ${label.toLowerCase()}`} onClick={(event) => {
        const input = event.currentTarget.previousElementSibling as HTMLInputElement;
        void navigator.clipboard.writeText(url).then(() => setCopied(true), () => input.focus());
      }}><Copy size={16} aria-hidden />{copied ? "Copied" : "Copy"}</Button>
    </div>
  );
}

/** A link that is meant for somebody else: copy it, send it with the phone's own share sheet, or let them scan it. */
export function SendLink({ url, title }: { url: string; title: string }) {
  return (
    <div className="flex flex-col gap-4">
      <CopyLink url={url} />
      <div className="flex items-center gap-4 rounded-xl bg-paper p-4">
        <QrCode text={url} />
        <div className="flex min-w-0 flex-col items-start gap-3 text-sm">
          <p>Let someone near you scan this with their camera.</p>
          {/* Closing the share sheet rejects, and that isn't an error. */}
          {"share" in navigator && <Button onClick={() => void navigator.share({ title, url }).catch(() => undefined)}><Share size={16} aria-hidden />Send it</Button>}
        </div>
      </div>
    </div>
  );
}

/** Drawn here, so the link inside never leaves the device. */
function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const { data, size } = encode(text, { border: 2 });
    return { size, path: data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : []))).join("") };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code for this link" shapeRendering="crispEdges" className="size-36 shrink-0 rounded-lg bg-white text-ink sm:size-40">
      <path d={path} fill="currentColor" />
    </svg>
  );
}
