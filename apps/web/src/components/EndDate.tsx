import { useState } from "react";
import { useExpiry } from "../lib/expiry.ts";
import { formatDate, now } from "../lib/format.ts";
import { inputClass, Picker } from "./ui.tsx";

const HOUR = 3600;
const PRESETS = [[HOUR, "1 hour"], [24 * HOUR, "1 day"], [7 * 24 * HOUR, "1 week"], [30 * 24 * HOUR, "30 days"], [0, "No end"], [-1, "Pick a date"]] as const;
const CUSTOM = -1;

/** Picks when access ends. `null` means never. */
export function useEndDate(seconds: number = 7 * 24 * HOUR) {
  const [preset, setPreset] = useState(seconds);
  const [date, setDate] = useState("");
  const picked = Math.floor(new Date(date).getTime() / 1000);
  const [expired, setExpired] = useState<number>();
  useExpiry(preset === CUSTOM && Number.isFinite(picked) ? picked : null, () => setExpired(picked));
  const valid = preset !== CUSTOM || (picked !== expired && picked > now());
  const end = (): number | null => (preset === CUSTOM ? picked : preset === 0 ? null : now() + preset);
  const field = (
    <fieldset className="flex min-w-0 flex-col gap-1.5 text-sm">
      <legend className="mb-1.5 font-medium">Access ends</legend>
      <Picker label="Access ends" value={preset} options={PRESETS as readonly (readonly [number, string])[]} onPick={setPreset} />
      {preset === CUSTOM && <input type="datetime-local" className={inputClass} value={date} onChange={(event) => setDate(event.target.value)} aria-label="Date and time" />}
      <p className="text-[13px] text-muted">
        {!valid ? "Choose a time in the future." : end() === null ? "Until you remove access." : `Ends automatically on ${formatDate(end()!)}.`}
      </p>
    </fieldset>
  );
  return { end, valid, field };
}
