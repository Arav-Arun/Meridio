import type { Member, RoleName } from "@meridio/core";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { cx, explorer, formatDate, formatUntil } from "../lib/format.ts";
import { ROLE } from "../lib/words.ts";

interface Props {
  /** The address Stellar has for this person or folder. */
  address: string;
  title: ReactNode;
  subtitle?: ReactNode;
  role: RoleName | null;
  until: number | null;
  state?: Member["state"];
  actions?: ReactNode;
  /** Where a click on the ticket leads. */
  href?: string;
}

/** One person's access to one folder, like a ticket that stops working after its date. */
export function Ticket({ address, title, subtitle, role, until, state = "active", actions, href }: Props) {
  const account = address.startsWith("C");
  const number = <span className="text-[17px] font-bold leading-none tracking-wide tabular-nums">{address.slice(-6).toUpperCase()}</span>;
  return (
    <div className={cx("ticket relative flex min-h-[84px] items-stretch", state === "ended" && "ticket-ended")}>
      <div className="flex w-(--stub) shrink-0 flex-col items-center justify-center gap-1.5 px-1.5 text-stamp">
        {number}
        {account && (
          <a href={explorer("contract", address)} target="_blank" rel="noreferrer noopener" className="relative z-10 text-[11px] leading-none underline decoration-stamp/40 underline-offset-2">
            On Stellar
          </a>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-3 pl-4 pr-3">
        <div className="min-w-0 flex-1 basis-40">
          <p className="truncate font-semibold">{href ? <Link href={href} className="after:absolute after:inset-0">{title}</Link> : title}</p>
          {subtitle && <p className="text-sm text-muted [overflow-wrap:anywhere]">{subtitle}</p>}
        </div>
        <div className="flex items-center justify-between gap-3 max-sm:grow">
          <div className="sm:text-right">
            <p className="text-sm font-semibold">{role ? ROLE[role] : "Offer pending"}</p>
            {role && <p className="text-sm text-muted" title={until === null ? undefined : formatDate(until)}>{state === "waiting" ? "Not started yet" : formatUntil(until)}</p>}
          </div>
          {actions}
        </div>
      </div>
    </div>
  );
}
