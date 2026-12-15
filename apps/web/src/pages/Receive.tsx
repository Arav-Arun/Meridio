import { boxKeys, toBase64Url } from "@meridio/core";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Code } from "../components/Code.tsx";
import { CopyLink } from "../components/CopyLink.tsx";
import { meridio } from "../lib/meridio.ts";
import { explain } from "../lib/words.ts";

export function Receive() {
  const keys = useMemo(() => boxKeys(), []);
  const link = location.origin + "/give#" + toBase64Url(keys.public);
  const [, go] = useLocation();
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const stop = new AbortController();
    const listen = async () => {
      for (let after = 0; ; ) {
        const notes = await meridio.received(keys, after, stop.signal);
        const real = notes.find(note => note.secret);
        if (real) return go("/o#" + real.secret);
        after = notes.at(-1)?.at ?? after;
      }
    };
    listen().catch((error: unknown) => { if (!stop.signal.aborted) setProblem(explain(error)); });
    return () => stop.abort();
  }, [keys, go, attempt]);

  return (
    <main className="sky">
      <section className="panel">
        <h1>Receive files here</h1>
        <p className="hint">Scan with your other device, then choose the files you want to send to this screen.</p>
        <Code text={link} label="QR code to send files to this device" />
        {problem ? <>
          <p role="alert">{problem}</p>
          <div className="actions"><button type="button" className="button" onClick={() => { setProblem(undefined); setAttempt(attempt + 1); }}>Reconnect</button></div>
        </> : <>
          <p className="waiting" role="status">Waiting for files</p>
          <div className="actions"><CopyLink link={link} quiet /></div>
        </>}
      </section>
    </main>
  );
}
