import { fromBase64Url } from "@meridio/core";
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useFiles } from "../components/useFiles.tsx";
import { meridio } from "../lib/meridio.ts";
import { useHash } from "../lib/useHash.ts";
import { useSender } from "../lib/useSender.ts";
import { explain, fileList } from "../lib/words.ts";
import { Check, MonitorSmartphone, Plus } from "lucide-react";
import { Folder } from "../components/Folder.tsx";

function readDevice(code: string) {
  try {
    const device = fromBase64Url(code);
    return device.length === 32 ? device : undefined;
  } catch {
    return undefined;
  }
}

/** Opened by scanning another screen's "receive" code. The file goes to that screen only. */
export function Give() {
  const device = readDevice(useHash());
  const { sending, start, reset } = useSender();
  const files = useFiles(start, Boolean(device) && !sending);
  const handed = useRef<string>(undefined);
  const [problem, setProblem] = useState<string>();

  const secret = sending?.sent.secret;
  useEffect(() => {
    // Handed over at once, so the other screen shows something while the upload runs.
    if (!device || !secret || handed.current === secret) return;
    handed.current = secret;
    meridio.handTo(device, fromBase64Url(secret)).catch((error: unknown) => setProblem(explain(error)));
  }, [device, secret]);

  const opened = (sending?.opened ?? 0) > 0;
  const failure = problem ?? (sending?.stage === "failed" ? explain(sending.error) : undefined);
  const again = () => {
    setProblem(undefined);
    reset();
  };

  return (
    <main className="sky" data-over={files.over}>

      {files.picker}
      <section className="panel" data-open={opened} aria-live="polite">
        {!device ? (
          <>
            <h1>Scan the code again</h1>
            <p>This link is incomplete. Open Receive on the other screen and scan its code.</p>
            <div className="actions"><Link href="/" className="button">Go to Meridio</Link></div>
          </>
        ) : failure ? (
          <>
            <h1>That didn’t go through</h1>
            <p>{failure}</p>
            <div className="actions"><button type="button" className="button" onClick={again}>Choose the file again</button></div>
          </>
        ) : !sending ? (
          <>
            <Folder />
            <h1>Send to paired device</h1>
            <p className="hint">{files.problem ?? "Your files will appear on the screen you scanned."}</p>
            <div className="actions"><button type="button" className="button" onClick={files.choose}><Plus size={18} />Choose files</button></div>
          </>
        ) : (
          <>
            <div className={opened ? "symbol success" : "symbol"}>{opened ? <Check /> : <MonitorSmartphone />}</div>
            <h1>{opened ? "Files opened" : sending.stage === "ready" ? "Check the other screen" : "Sending files…"}</h1>
            <p>{fileList(sending.files.map((f) => f.name))}</p>
            {sending.stage === "storing" && <progress value={sending.progress} max={1} aria-label="Uploading" />}
            {opened && <p className="hint">To send another, open Receive on that screen again.</p>}
          </>
        )}
      </section>
    </main>
  );
}
