import { Check, TriangleAlert } from "lucide-react";
import { type RefObject, useState } from "react";
import { drive } from "../lib/app.tsx";
import { explain } from "../lib/errors.ts";

interface Batch {
  id: string;
  label: string;
  done: number;
  state: "working" | "done" | "failed";
  error?: unknown;
}

/** Uploads into one folder. Each drop is one batch, saved as one change. */
export function useUploads(folder: string) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const update = (id: string, change: Partial<Batch>) => setBatches((all) => all.map((batch) => (batch.id === id ? { ...batch, ...change } : batch)));
  const add = async (list: FileList | null) => {
    const files = [...(list ?? [])];
    if (files.length === 0) return;
    const id = crypto.randomUUID();
    const label = files.length === 1 ? files[0]!.name : `${files.length} files`;
    setBatches((all) => [{ id, label, done: 0, state: "working" }, ...all.filter((batch) => batch.state !== "done")]);
    try {
      await drive.upload(folder, files.map((data) => ({ name: data.name, data })), (file, done) => update(id, { done: (file + done) / files.length }));
      update(id, { state: "done" });
    } catch (error) {
      update(id, { state: "failed", error });
    }
  };
  return { batches, add };
}

interface Props {
  uploads: ReturnType<typeof useUploads>;
  picker: RefObject<HTMLInputElement | null>;
}

export function UploadQueue({ uploads: { batches, add }, picker }: Props) {
  return (
    <>
      <input ref={picker} type="file" multiple hidden onChange={(event) => (void add(event.target.files), (event.target.value = ""))} />
      <ul aria-label="Uploads" className="flex flex-col gap-2 empty:hidden">
        {batches.map(({ id, label, done, state, error }) => (
          <li key={id} className="surface rounded-xl px-4 py-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="truncate font-semibold">{label}</span>
              {state === "working" && <span className="shrink-0 text-muted">{done < 1 ? "Encrypting and uploading" : "Saving to your folder"}</span>}
              {state === "done" && <span className="inline-flex shrink-0 items-center gap-1 text-private"><Check size={15} aria-hidden />Saved</span>}
              {state === "failed" && <span className="inline-flex shrink-0 items-center gap-1 text-danger"><TriangleAlert size={15} aria-hidden />Not saved</span>}
            </div>
            {state === "working" && <progress value={done} max={1} className="mt-2 h-1.5 w-full accent-action" aria-label={`Uploading ${label}`} />}
            {state === "failed" && <p className="mt-1 text-danger">{explain(error).title}. {explain(error).detail}</p>}
          </li>
        ))}
      </ul>
    </>
  );
}
