import { CircleHelp, Handshake, History, PenLine, Send, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { HowItWorks } from "./HowItWorks.tsx";

const tabs = [
  { href: "/new", label: "New deal", Icon: PenLine },
  { href: "/deals", label: "Deals", Icon: Handshake },
  { href: "/send", label: "Send files", Icon: Send },
  { href: "/activity", label: "Activity", Icon: History },
];

/** These pages explain file sharing. The rest explain deals. */
const FILE_PAGES = ["/send", "/receive", "/give", "/o", "/activity"];

export function Header() {
  const [path] = useLocation();
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const label = tabs.find(tab => tab.href === path)?.label ??
      ({ "/d": "Deal", "/receive": "Receive files", "/balance": "Balance", "/o": "Open files", "/give": "Send to device" } as Record<string, string>)[path];
    document.title = path === "/" ? "Meridio: the contract that pays you" : (label ?? "Page not found") + " · Meridio";
    window.scrollTo(0, 0);
    setHelp(false);
  }, [path]);
  return (
    <header className="header">
      <Link href="/" className="brand"><img src="/mark.svg" alt="" width="35" height="32" />Meridio</Link>
      <nav aria-label="Main">
        {tabs.map(({ href, label, Icon }) =>
          <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>
            <Icon size={17} />{label}
          </Link>
        )}
      </nav>
      <div className="utilities">
        {FILE_PAGES.includes(path)
          ? <button type="button" className="help" onClick={() => setHelp(true)} aria-label="How file sharing works"><CircleHelp size={20} /><span>How it works</span></button>
          : <a href="/#how" className="help" aria-label="How it works"><CircleHelp size={20} /><span>How it works</span></a>}
        <Link href="/balance" className="balance-link" aria-current={path === "/balance" ? "page" : undefined}>
          <Wallet size={17} />Balance
        </Link>
      </div>
      {help && <HowItWorks onClose={() => setHelp(false)} />}
    </header>
  );
}
