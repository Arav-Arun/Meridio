import type { FileEntry } from "@meridio/core";
import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { drive } from "../lib/app.tsx";
import { formatBytes } from "../lib/format.ts";
import { saveBlob } from "../lib/save.ts";
import { Button, Dialog, ErrorNote } from "./ui.tsx";

const TEXT_LIMIT = 200_000;
const isText = (type: string) => type.startsWith("text/") || ["application/json", "application/xml", "application/javascript"].includes(type);
const isMedia = (type: string) => /^(image|video|audio)\//.test(type) && type !== "image/svg+xml";

/** Downloads a file, opens it here and shows it, if the browser knows how. */
export function FilePreview({ file, onClose }: { file: FileEntry; onClose: () => void }) {
  const [blob, setBlob] = useState<Blob>();
  const [done, setDone] = useState(0);
  const [error, setError] = useState<unknown>();
  useEffect(() => void drive.download(file, setDone).then(setBlob, setError), [file]);
  return (
    <Dialog wide title={file.name} onClose={onClose}>
      <ErrorNote error={error} />
      {!blob && !error && (
        <div role="status" className="grid gap-2 py-8 text-center text-sm text-muted">
          Opening on this device
          <progress value={done} max={1} className="mx-auto h-1.5 w-48 accent-action" />
        </div>
      )}
      {blob && <Content blob={blob} name={file.name} type={file.type} />}
      {blob && (
        <div className="flex items-center justify-between gap-3 text-sm text-muted">
          <span>{formatBytes(file.size)}. Decrypted on this device.</span>
          <Button onClick={() => saveBlob(blob, file.name)}><Download size={16} aria-hidden />Download</Button>
        </div>
      )}
    </Dialog>
  );
}

export function Content({ blob, name, type }: { blob: Blob; name: string; type: string }) {
  const [url, setUrl] = useState<string>();
  const [text, setText] = useState<string>();
  useEffect(() => {
    // The type comes from whoever uploaded the file. Giving the browser only types it can't run as a page keeps a file
    // that pretends to be a picture from running scripts here.
    const made = URL.createObjectURL(new Blob([blob], { type: isMedia(type) || type === "application/pdf" ? type : "application/octet-stream" }));
    setUrl(made);
    if (isText(type)) void blob.slice(0, TEXT_LIMIT).text().then(setText);
    return () => URL.revokeObjectURL(made);
  }, [blob, type]);

  if (!url) return null;
  if (isText(type)) {
    return <pre className="max-h-[65vh] overflow-auto whitespace-pre-wrap rounded-xl border border-line bg-paper p-4 text-sm">{text}{blob.size > TEXT_LIMIT && "\n…"}</pre>;
  }
  if (type === "application/pdf") return <iframe src={url} title={name} className="h-[68vh] w-full rounded-xl border border-line" />;
  if (!isMedia(type)) return <p className="rounded-xl bg-paper p-6 text-center text-sm text-muted">There’s no preview for this kind of file. Download it to open it.</p>;
  if (type.startsWith("video/")) return <video src={url} controls className="max-h-[68vh] w-full rounded-xl bg-ink" />;
  if (type.startsWith("audio/")) return <audio src={url} controls className="w-full" />;
  return <img src={url} alt={name} className="mx-auto max-h-[68vh] rounded-xl object-contain" />;
}
