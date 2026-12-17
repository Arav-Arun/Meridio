import { DriveError, isDriveError, type LinkFile, type OpenedLink } from "@meridio/core";
import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useLocationProperty } from "wouter/use-browser-location";
import { Content } from "../components/FilePreview.tsx";
import { FileIcon } from "../components/rows.tsx";
import { Button, ErrorNote, Skeleton, Wordmark } from "../components/ui.tsx";
import { drive, useAction } from "../lib/app.tsx";
import { useExpiry } from "../lib/expiry.ts";
import { formatBytes, formatDate } from "../lib/format.ts";
import { saveBlob, saveTogether } from "../lib/save.ts";

/** What somebody sees when they open a link. They don't need an account. */
export function LinkPage() {
  const fragment = useLocationProperty(() => location.hash.slice(1));
  return <SharedFiles key={fragment} fragment={fragment} />;
}

function SharedFiles({ fragment }: { fragment: string }) {
  const [opened, setOpened] = useState<OpenedLink>();
  const [error, setError] = useState<unknown>();
  const saving = useAction();
  useEffect(() => {
    let active = true;
    void drive.openLink(fragment).then((data) => { if (active) setOpened(data); }, (problem) => { if (active) setError(problem); });
    return () => { active = false; };
  }, [fragment]);
  useExpiry(opened?.until, () => {
    setOpened(undefined);
    setError(new DriveError("no-access"));
  });
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-7 px-5 py-8">
      <Link href="/" className="w-fit"><Wordmark /></Link>
      {error ? <ErrorNote error={error} /> : !opened && <Skeleton />}
      {opened && (
        <main className="flex flex-col gap-6 [overflow-wrap:anywhere]">
          <div><h1 className="text-3xl font-bold tracking-[-0.04em]">{opened.name}</h1><p className="mt-2 text-sm text-muted">{opened.until === null ? "No end date" : `Access ends ${formatDate(opened.until)}`}. Files are decrypted on this device.</p></div>
          {opened.files.length > 1 && <Button className="w-fit" busy={saving.busy} onClick={() => void saving.run(() => saveTogether(opened.name, opened.files))}><Download size={16} aria-hidden />Download all</Button>}
          <ErrorNote error={saving.error} />
          {opened.files.length === 0 && <p>There are no files in here yet.</p>}
          {opened.files.map((file, i) => <OpenedFile key={i} file={file} open={opened.files.length === 1} />)}
        </main>
      )}
      <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-sm text-muted">Share your own files this way, for free.<Link href="/start" className="font-semibold text-action underline underline-offset-2">Get a drive</Link></footer>
    </div>
  );
}

function OpenedFile({ file, open }: { file: LinkFile; open: boolean }) {
  const [blob, setBlob] = useState<Blob>();
  const { busy, error, run } = useAction();
  const load = async () => {
    if (blob) {
      await file.checkAccess().catch((problem: unknown) => {
        if (isDriveError(problem) && (problem.code === "no-access" || problem.code === "not-found")) setBlob(undefined);
        throw problem;
      });
      return blob;
    }
    const loaded = await file.load();
    setBlob(loaded);
    return loaded;
  };
  useEffect(() => {
    if (open) void run(load);
  }, []);
  return (
    <section className="surface flex flex-col gap-4 p-4">
      <div className="flex items-center gap-3">
        <FileIcon type={file.type} name={file.name} />
        <span className="min-w-0 flex-1"><strong className="block truncate font-semibold">{file.name}</strong><span className="block truncate text-sm text-muted">{file.path.length > 0 && `${file.path.join(" / ")}, `}{formatBytes(file.size)}</span></span>
        <Button variant="primary" busy={busy} onClick={() => void run(async () => saveBlob(await load(), file.name))}><Download size={16} aria-hidden />Download</Button>
      </div>
      {blob && <Content blob={blob} name={file.name} type={file.type} />}
      <ErrorNote error={error} />
    </section>
  );
}
