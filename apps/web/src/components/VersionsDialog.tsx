import type { FileEntry } from "@meridio/core";
import { FileCheck2 } from "lucide-react";
import { useRef, useState } from "react";
import { drive, useAction, useLoad } from "../lib/app.tsx";
import { formatBytes, formatDate } from "../lib/format.ts";
import { saveFile } from "../lib/save.ts";
import { Button, Dialog, ErrorNote, Skeleton } from "./ui.tsx";

export function VersionsDialog({ file, canWrite, onClose }: { file: FileEntry; canWrite: boolean; onClose: () => void }) {
  const { data, error } = useLoad(`versions:${file.folder}:${file.id}`, () => drive.versions(file));
  const action = useAction();
  return (
    <Dialog title={`Versions of ${file.name}`} onClose={onClose}>
      {!data && !error && <Skeleton rows={2} />}
      <ErrorNote error={error ?? action.error} />
      <ul className="flex flex-col divide-y divide-line text-sm">
        {data?.map((version, i) => (
          <li key={version.version} className="flex items-center justify-between gap-3 py-2.5">
            <span>
              <strong className="font-semibold">Version {version.version}{i === 0 && ", the newest"}</strong>
              <span className="block text-[13px] text-muted">{formatBytes(version.size)}, {version.by.name}, {formatDate(version.at)}</span>
            </span>
            <span className="flex">
              <Button variant="quiet" className="px-2.5" onClick={() => void action.run(() => saveFile(version))}>Download</Button>
              {canWrite && i > 0 && <Button variant="quiet" className="px-2.5" busy={action.busy} onClick={() => void action.run(() => drive.restoreVersion(version))}>Restore</Button>}
            </span>
          </li>
        ))}
      </ul>
      <CheckCopy file={file} />
    </Dialog>
  );
}

/** Answers "has this document been changed?" by comparing a copy with every version, on this device. */
function CheckCopy({ file }: { file: FileEntry }) {
  const picker = useRef<HTMLInputElement>(null);
  const [answer, setAnswer] = useState<FileEntry | null>();
  const { busy, error, run } = useAction();
  return (
    <div className="flex flex-col gap-2 bg-paper p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>Got a copy from somewhere else?</span>
        <Button busy={busy} onClick={() => picker.current?.click()}><FileCheck2 size={16} aria-hidden />Check a copy</Button>
      </div>
      <input ref={picker} type="file" hidden onChange={(event) => {
        const [copy] = event.target.files ?? [];
        if (copy) {
          setAnswer(undefined);
          void run(async () => setAnswer(await drive.checkCopy(file, copy)));
        }
        event.target.value = "";
      }} />
      <div role="status">
        {answer && <p className="text-private"><strong className="font-semibold">Unchanged.</strong> It’s exactly version {answer.version}, saved {formatDate(answer.at)}.</p>}
        {answer === null && <p className="text-danger"><strong className="font-semibold">Not the same.</strong> It doesn’t match any version here, so somebody changed it or it’s another file.</p>}
      </div>
      <ErrorNote error={error} />
    </div>
  );
}
