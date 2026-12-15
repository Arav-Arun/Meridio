import { BadgeCheck, ExternalLink, TriangleAlert } from "lucide-react";
import { drive, useLoad } from "../lib/app.tsx";
import { explorer, formatDate } from "../lib/format.ts";
import { describe } from "../lib/words.ts";
import { shortAddress } from "@meridio/core";
import { Chip, Dialog, ErrorNote, Skeleton } from "./ui.tsx";

/** A folder's whole history, replayed here and checked against the fingerprint that Stellar keeps. */
export function HistoryDialog({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const { data, error } = useLoad(`history:${id}`, async () => {
    const { entries, genuine } = await drive.activity(id);
    const accounts = entries.flatMap(({ action }) => (action.tag === "Shared" || action.tag === "OwnershipOffered" ? [action.values[0]] : action.tag === "Removed" ? [...action.values[0]] : []));
    const people = await Promise.all([...new Set(accounts)].filter((who) => who.startsWith("C")).map((who) => drive.findPerson(who).catch(() => undefined)));
    const names = new Map(people.flatMap((person) => (person?.name ? [[person.account, person.name] as const] : [])));
    return { entries, genuine, nameOf: (who: string) => names.get(who) ?? shortAddress(who) };
  });
  return (
    <Dialog title={`History of ${name}`} onClose={onClose}>
      <ErrorNote error={error} />
      {!data && !error && <Skeleton />}
      {data && (data.genuine
        ? <Chip tone="good"><BadgeCheck size={16} aria-hidden />Checked: this is the full history, exactly as Stellar recorded it</Chip>
        : <Chip tone="warn"><TriangleAlert size={16} aria-hidden />Some entries are still arriving, or don’t match Stellar</Chip>)}
      <ol className="flex flex-col divide-y divide-line text-sm">
        {data?.entries.map(({ number, at, by, action, tx }) => (
          <li key={number} className="flex items-center justify-between gap-4 py-3">
            <span>
              <strong className="font-semibold">{by.name ?? shortAddress(by.account)}</strong> {describe(action, data.nameOf)}
              <span className="block text-[13px] text-muted">{formatDate(at)}</span>
            </span>
            <a href={explorer("tx", tx)} target="_blank" rel="noreferrer noopener" aria-label="See this on Stellar" title="See this on Stellar" className="rounded-lg p-2 text-muted hover:bg-paper hover:text-ink"><ExternalLink size={16} aria-hidden /></a>
          </li>
        ))}
      </ol>
    </Dialog>
  );
}
