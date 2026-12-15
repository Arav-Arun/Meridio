import { useEffect } from "react";
import { Link } from "wouter";
import { Network, Stellar } from "../components/Stellar.tsx";
import { dealsUrl } from "../lib/meridio.ts";
import { useHash } from "../lib/useHash.ts";

const steps = [
  { title: "Write the deal", text: "Say what you’ll make, the deposit and what each stage costs. Sign it with your fingerprint and send the link." },
  { title: "They sign, the money moves", text: "Their signature pays your deposit and sets the rest aside, in one step. If either side doesn’t sign, nothing is paid." },
  { title: "Deliver it locked", text: "They see the file names and your note. Nobody can open the files yet." },
  { title: "They accept, it unlocks", text: "Your payment and their key arrive in the same transaction. Nobody has to go first." },
];

const troubles = [
  { when: "They go quiet after you deliver", then: "When the review time runs out, you’re paid and the files unlock." },
  { when: "The work never arrives", then: "Once the deadline passes, whatever is still held goes back to the client." },
  { when: "It isn’t right yet", then: "The client sends it back with a note. The files stay locked and the money stays held." },
  { when: "You both want to stop", then: "Agree on how to divide what’s left. It happens when both of you sign." },
];

export function Landing() {
  const section = useHash();
  // The page draws after the browser looks for the section, so find it again here.
  useEffect(() => document.getElementById(section)?.scrollIntoView({ behavior: "smooth" }), [section]);

  return (
    <main className="landing">
      <section className="opening">
        <h1>The contract that pays you</h1>
        <p>Send a deal as a link. When your client signs, the deposit reaches you and the rest is set aside. Your files unlock the moment they’re paid for.</p>
        <div className="actions">
          <Link href="/new" className="button">Write a deal</Link>
          <a href="#how" className="button quiet">See how it works</a>
        </div>
        <Network href={dealsUrl} />
      </section>

      <div className="story">
        <section id="how">
          <h2>How a deal runs</h2>
          <ol className="steps">{steps.map(({ title, text }) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}</ol>
        </section>

        <section className="split">
          <div>
            <h2>When things go wrong</h2>
            <p>The rules are agreed before anyone starts, and Stellar carries them out. There’s no support ticket and no referee.</p>
          </div>
          <dl>{troubles.map((t) => <div key={t.when}><dt>{t.when}</dt><dd>{t.then}</dd></div>)}</dl>
        </section>

        <section className="split">
          <div>
            <h2>What other people can see</h2>
            <p>Your words and files are locked on your device before they’re sent. The key travels in the part of the link that browsers never send to a server.</p>
          </div>
          <dl>
            <div><dt>Anyone, on <Stellar /></dt><dd>Two account addresses, the amounts, the dates, and fingerprints that prove what was signed.</dd></div>
            <div><dt>Meridio’s server</dt><dd>Locked files, and half of each file key. It gives that half up only in the transaction that pays you. It also sees your IP address.</dd></div>
            <div><dt>Only people with the link</dt><dd>Names, terms, notes and file names. Share it the way you’d share the contract itself.</dd></div>
          </dl>
        </section>

        <section className="last">
          <h2>Try it with play money</h2>
          <p>Meridio runs on Stellar’s test network for now, so the money is free and has no value. All you need is a passkey.</p>
          <div className="actions">
            <Link href="/new" className="button">Write a deal</Link>
            <Link href="/send" className="button quiet">Just send a file</Link>
          </div>
        </section>
        <footer><a href={dealsUrl} target="_blank" rel="noreferrer">View the contract</a><span>The contracts haven’t been audited.</span></footer>
      </div>
    </main>
  );
}
