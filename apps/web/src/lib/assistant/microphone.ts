import { Dismissed, WalletProblem as Problem } from "../wallets/index.ts";

const SAMPLE_RATE = 16_000;
const LONGEST = 15_000;
const QUIET_FOR = 1_400;
const LOUD = 0.015;

export interface Recording {
  stop(): void;
  /** Everything that was said, as one channel at the rate the speech model wants. */
  audio: Promise<Float32Array>;
}

/** Records until the person stops talking, presses stop, or 15 seconds have passed. */
export async function record(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((error: DOMException) => {
    throw error.name === "NotAllowedError" ? new Dismissed() : new Problem("No microphone was found. Type instead.");
  });
  const recorder = new MediaRecorder(stream);
  const parts: Blob[] = [];
  recorder.addEventListener("dataavailable", (event) => parts.push(event.data));
  const stopped = new Promise<void>((resolve) => recorder.addEventListener("stop", () => resolve()));

  const context = new AudioContext();
  const meter = context.createAnalyser();
  context.createMediaStreamSource(stream).connect(meter);
  const wave = new Float32Array(meter.fftSize);
  const startedAt = Date.now();
  let heardAt = 0;
  const stop = () => {
    if (recorder.state === "recording") recorder.stop();
  };
  const timer = setInterval(() => {
    meter.getFloatTimeDomainData(wave);
    if (wave.some((value) => Math.abs(value) > LOUD)) heardAt = Date.now();
    if ((heardAt && Date.now() - heardAt > QUIET_FOR) || Date.now() - startedAt > LONGEST) stop();
  }, 100);

  recorder.start();
  const finish = async (): Promise<Float32Array> => {
    await stopped;
    clearInterval(timer);
    for (const track of stream.getTracks()) track.stop();
    await context.close();
    const reader = new OfflineAudioContext(1, 1, SAMPLE_RATE);
    return (await reader.decodeAudioData(await new Blob(parts).arrayBuffer())).getChannelData(0).slice();
  };
  return { stop, audio: finish() };
}
