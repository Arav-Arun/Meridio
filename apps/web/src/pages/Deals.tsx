import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { type DealRecord, shelf } from "../lib/shelf.ts";
import { money } from "../lib/words.ts";

export function Deals() {
  const [records, setRecords] = useState<DealRecord[]>();
  useEffect(() => void shelf.all().then((all) => setRecords(all.filter((r) => r.kind === "deal"))), []);
  return (
    <main className="desk">
      <section className="sheet">
        <h1>Your deals</h1>
        <p className="hint">This list is kept in this browser only. Keep a deal’s link if you want to open it somewhere else.</p>
        {records && records.length > 0 && (
          <ul className="records">
            {records.map((r) => (
              <li key={r.secret}>
                <Link href={`/d#${r.secret}`}>
                  <div><strong>{r.title}</strong><span>With {r.other}</span></div>
                  <span>{money(r.amount)}</span><ChevronRight size={18} />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="actions"><Link href="/new" className="button">{records?.length ? "New deal" : "Write your first deal"}</Link></div>
      </section>
    </main>
  );
}
