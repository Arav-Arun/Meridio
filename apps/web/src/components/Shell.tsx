import { Activity, FolderClosed, Inbox, LogOut, Settings, ShieldCheck, Users } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, Redirect, useLocation } from "wouter";
import { useApp } from "../lib/app.tsx";
import { cx } from "../lib/format.ts";
import { CommandBar } from "./CommandBar.tsx";
import { ReceiptsDrawer } from "./ReceiptsDrawer.tsx";
import { ErrorNote, Skeleton, Wordmark } from "./ui.tsx";

const PLACES = [
  { href: "/drive", label: "My drive", short: "Drive", icon: FolderClosed },
  { href: "/shared", label: "Shared with me", short: "Shared", icon: Inbox },
  { href: "/teams", label: "Teams", short: "Teams", icon: Users },
  { href: "/access", label: "Who has access", short: "Access", icon: ShieldCheck },
  { href: "/settings", label: "Settings", short: "Settings", icon: Settings },
] as const;

/** The frame around every signed-in screen. */
export function Shell({ children }: { children: ReactNode }) {
  const { me, waitingFor, receipts, signOut } = useApp();
  const [path] = useLocation();
  const [receiptsOpen, setReceiptsOpen] = useState(false);
  if (me === undefined) return <div className="mx-auto grid max-w-4xl gap-5 p-8"><ErrorNote error={waitingFor} /><Skeleton /></div>;
  if (!me?.name) return <Redirect to={`/start?next=${encodeURIComponent(path)}`} />;

  const working = receipts.some((receipt) => receipt.state === "working");
  const place = (compact: boolean) => ({ href, label, short, icon: Icon }: (typeof PLACES)[number]) => {
    const active = path.startsWith(href);
    return (
      <Link key={href} href={href} aria-current={active ? "page" : undefined}
        className={cx(
          compact ? "flex flex-1 flex-col items-center gap-1 py-2 text-[11px]" : "flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[15px]",
          "font-medium",
          active ? (compact ? "text-action" : "bg-action-soft text-action") : "text-muted hover:text-ink",
        )}>
        <Icon size={compact ? 21 : 18} aria-hidden />{compact ? short : label}
      </Link>
    );
  };
  return (
    <div className="workspace min-h-dvh lg:grid lg:grid-cols-[244px_minmax(0,1fr)]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-3">Skip to content</a>
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-card p-5 lg:flex">
        <Link href="/drive" className="mx-3 mt-2 mb-9 w-fit"><Wordmark /></Link>
        <nav aria-label="Places" className="grid gap-1">{PLACES.map(place(false))}</nav>
        <div className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-4 pl-3">
          <span className="truncate text-sm font-semibold">{me.name}</span>
          <button type="button" onClick={() => void signOut()} aria-label="Sign out" title="Sign out" className="rounded-lg p-2 text-muted hover:bg-paper hover:text-ink"><LogOut size={17} aria-hidden /></button>
        </div>
      </aside>
      <div className="min-w-0 pb-20 lg:pb-0">
        <header className="sticky top-0 z-30 border-b border-line bg-card/95 pt-[env(safe-area-inset-top)]">
          <div className="mx-auto flex min-h-[68px] max-w-5xl items-center gap-3 px-4 sm:px-8">
            <Link href="/drive" className="lg:hidden" aria-label="My drive"><Wordmark className="[&]:text-[0px] [&>span]:text-[24px]" /></Link>
            <div className="min-w-0 flex-1"><CommandBar /></div>
            <button type="button" onClick={() => setReceiptsOpen(true)} className="inline-flex min-h-10 items-center gap-2 rounded-[10px] px-3 text-sm font-medium text-muted hover:bg-paper hover:text-ink">
              <Activity size={18} className={cx(working && "animate-pulse text-action")} aria-hidden /><span className="max-sm:sr-only">Activity</span>
            </button>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-5xl px-4 py-7 sm:px-8 lg:py-10">{children}</main>
      </div>
      <nav aria-label="Places" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">{PLACES.map(place(true))}</nav>
      {receiptsOpen && <ReceiptsDrawer onClose={() => setReceiptsOpen(false)} />}
    </div>
  );
}
