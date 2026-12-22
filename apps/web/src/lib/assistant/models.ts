import type { Embed } from "@meridio/assistant";
import type { Answer, Job, Message } from "./models.worker.ts";

type Request = Job extends infer J ? (J extends Job ? Omit<J, "id"> : never) : never;

let worker: Worker | undefined;
let last = 0;
const waiting = new Map<number, (answer: Answer) => void>();
let onDownload: ((done: number) => void) | undefined;

function start(): Worker {
  const made = new Worker(new URL("./models.worker.ts", import.meta.url), { type: "module" });
  made.addEventListener("message", ({ data }: MessageEvent<Message>) => {
    if ("downloaded" in data) return onDownload?.(data.downloaded);
    waiting.get(data.id)?.(data);
    waiting.delete(data.id);
  });
  // A worker that can't start, or runs out of memory, never answers. The next question gets a new one.
  made.addEventListener("error", ({ message }) => {
    made.terminate();
    if (worker === made) worker = undefined;
    for (const [id, answer] of waiting) answer({ id, error: message || "The model stopped" });
    waiting.clear();
  });
  return made;
}

function ask(request: Request): Promise<Answer> {
  const id = ++last;
  worker ??= start();
  worker.postMessage({ id, ...request });
  return new Promise((resolve) => waiting.set(id, resolve));
}

export const embed: Embed = async (texts) => {
  const answer = await ask({ do: "embed", texts });
  if ("vectors" in answer) return answer.vectors;
  throw new Error("error" in answer ? answer.error : "No answer");
};

/** Writes down what was said. `progress` follows the one-time download. */
export async function transcribe(audio: Float32Array, progress: (done: number) => void): Promise<string> {
  onDownload = progress;
  const answer = await ask({ do: "transcribe", audio });
  onDownload = undefined;
  if ("text" in answer) return answer.text;
  throw new Error("The voice model couldn’t be loaded. Check your connection, or type instead.");
}
