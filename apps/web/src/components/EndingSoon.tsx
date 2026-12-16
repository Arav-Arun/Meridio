import type { Member } from "@meridio/core";
import { CalendarClock } from "lucide-react";
import { useState } from "react";
import { drive, useAction, useLoad } from "../lib/app.tsx";
import { formatUntil, now } from "../lib/format.ts";
import { Button, ErrorNote } from "./ui.tsx";

const DAY = 24 * 60 * 60;
const SOON = 2 * DAY;
const WEEK = 7 * DAY;
/** Remembers what may end, on this device only. */
const LET_GO = "meridio:let-end";

interface Ending {
  key: string;
  id: string;
  name: string;
  member: Member & { until: number };
}

const letGo = (): string[] => JSON.parse(localStorage.getItem(LET_GO) ?? "[]") as string[];

/** Access that ends within two days, so nobody is locked out by surprise. A link can't be extended, so it isn't here. */
export function EndingSoon() {
  const { data } = useLoad("access", () => drive.sharedThings());
  const [gone, setGone] = useState(letGo);
  const ending = (data ?? [])
    .flatMap(({ id, name, access }) =>
      access.members.flatMap((member): Ending[] => {
        const { until, kind, state } = member;
        if (until === null || state !== "active" || until > now() + SOON || (kind !== "person" && kind !== "team")) return [];
        return [{ key: `${id}/${member.id}/${until}`, id, name, member: { ...member, until } }];
      }),
    )
    .filter(({ key }) => !gone.includes(key))
    .sort((a, b) => a.member.until - b.member.until);
  if (ending.length === 0) return null;
  const letEnd = (key: string) => {
    // Old answers are dropped once nothing they're about is left.
    const next = [...gone.filter((other) => Number(other.split("/")[2]) > now()), key];
    localStorage.setItem(LET_GO, JSON.stringify(next));
    setGone(next);
  };
  return (
    <section aria-label="Ending soon" className="rounded-xl border border-ticket-edge bg-ticket">
      <h2 className="flex items-center gap-2 px-4 pt-3.5 text-sm font-semibold sm:px-5"><CalendarClock size={17} className="text-stamp" aria-hidden />Ending soon</h2>
      <ul>{ending.map((item) => <Row key={item.key} item={item} onLetEnd={() => letEnd(item.key)} />)}</ul>
    </section>
  );
}

function Row({ item: { id, name, member }, onLetEnd }: { item: Ending; onLetEnd: () => void }) {
  const { busy, error, run } = useAction();
  const { id: who, kind, label, role, until } = member;
  const extend = () => {
    const terms = { role, until: until + WEEK };
    return kind === "team" ? drive.shareWithTeam({ folder: id }, who, terms) : drive.share({ folder: id }, { account: who, name: label }, terms);
  };
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-52 text-[15px]"><strong className="font-semibold">{label}</strong> and {name}<span className="block text-[13px] text-muted">{formatUntil(until)}</span></p>
        <span className="flex gap-1">
          <Button variant="quiet" disabled={busy} onClick={onLetEnd}>Let it end</Button>
          <Button busy={busy} onClick={() => void run(extend)}>Extend a week</Button>
        </span>
      </div>
      <ErrorNote error={error} />
    </li>
  );
}
