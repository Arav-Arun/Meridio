import { MAX_BYTES } from "@meridio/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { size } from "../lib/words.ts";

/** Lets people choose files with a button, or drop them anywhere on the page. */
export function useFiles(onFiles: (files: File[]) => void, active: boolean) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string>();

  const take = useCallback(
    (files: File[]) => {
      const total = files.reduce((n, f) => n + f.size, 0);
      if (files.length === 0) return;
      if (total > MAX_BYTES) {
        setProblem(`That's ${size(total)}. Files can be up to ${size(MAX_BYTES)} in total.`);
        return;
      }
      setProblem(undefined);
      onFiles(files);
    },
    [onFiles],
  );

  useEffect(() => {
    if (!active) return;
    let depth = 0;
    const isFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    const enter = (event: DragEvent) => {
      if (!isFiles(event) || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      depth++;
      setOver(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const move = (event: DragEvent) => isFiles(event) && event.preventDefault();
    const drop = (event: DragEvent) => {
      if (!isFiles(event) || !event.dataTransfer) return;
      event.preventDefault();
      depth = 0;
      setOver(false);
      if (document.querySelector("dialog[open]")) return;
      const items = [...event.dataTransfer.items];
      if (items.some(item => item.webkitGetAsEntry?.()?.isDirectory)) {
        setProblem("Choose individual files or zip the folder first.");
        return;
      }
      take(items.map((item) => item.getAsFile()).filter((file): file is File => file !== null));
    };
    const listeners = { dragenter: enter, dragleave: leave, dragover: move, drop } as const;
    for (const [name, run] of Object.entries(listeners)) addEventListener(name, run as EventListener);
    return () => {
      setOver(false);
      for (const [name, run] of Object.entries(listeners)) removeEventListener(name, run as EventListener);
    };
  }, [active, take]);

  const picker = (
    <input
      ref={input}
      type="file"
      multiple
      hidden
      onChange={(event) => {
        take([...(event.target.files ?? [])]);
        event.target.value = "";
      }}
    />
  );
  return { picker, choose: () => input.current?.click(), over, problem };
}
