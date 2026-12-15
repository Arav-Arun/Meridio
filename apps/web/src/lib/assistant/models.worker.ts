// Runs two small open models in this browser, off the main thread: one that compares meanings and one that writes down
// speech. The models are downloaded once. Nothing that is searched or said ever leaves the device.

import { type AutomaticSpeechRecognitionPipeline, env, type FeatureExtractionPipeline, pipeline, type ProgressInfo } from "@huggingface/transformers";
import runtimeModule from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url";
import runtime from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";

// The code that runs the models comes from our own site. Only the models themselves are fetched, at fixed versions.
env.allowLocalModels = false;
// Its own cache would load that code through a blob address, which our content security policy forbids.
env.useWasmCache = false;
env.backends.onnx.wasm!.wasmPaths = { mjs: runtimeModule, wasm: runtime };

export type Job = { id: number } & ({ do: "embed"; texts: string[] } | { do: "transcribe"; audio: Float32Array });
export type Answer = { id: number } & ({ vectors: Float32Array[] } | { text: string } | { error: string });
export type Message = Answer | { downloaded: number };

const report = (info: ProgressInfo) => {
  if (info.status === "progress_total") postMessage({ downloaded: info.progress / 100 } satisfies Message);
};

let meaning: Promise<FeatureExtractionPipeline> | undefined;
const loadMeaning = () =>
  (meaning ??= pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", { revision: "751bff37182d3f1213fa05d7196b954e230abad9", dtype: "q8", device: "wasm", progress_callback: report }));

let speech: Promise<AutomaticSpeechRecognitionPipeline> | undefined;
const loadSpeech = () =>
  (speech ??= pipeline("automatic-speech-recognition", "onnx-community/whisper-base", { revision: "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c", dtype: "q8", device: "wasm", progress_callback: report }));

async function work(job: Job): Promise<{ vectors: Float32Array[] } | { text: string }> {
  if (job.do === "embed") {
    const output = await (await loadMeaning())(job.texts, { pooling: "mean", normalize: true });
    const size = output.dims.at(-1)!;
    const numbers = output.data as Float32Array;
    return { vectors: job.texts.map((_, i) => numbers.slice(i * size, (i + 1) * size)) };
  }
  const output = await (await loadSpeech())(job.audio, { language: "en", task: "transcribe" });
  return { text: (Array.isArray(output) ? output[0]! : output).text.trim() };
}

addEventListener("message", ({ data }: MessageEvent<Job>) => {
  work(data).then(
    (result) => postMessage({ id: data.id, ...result } satisfies Message),
    (error: unknown) => {
      // A failed download is tried again next time.
      if (data.do === "embed") meaning = undefined;
      else speech = undefined;
      postMessage({ id: data.id, error: String(error) } satisfies Message);
    },
  );
});
