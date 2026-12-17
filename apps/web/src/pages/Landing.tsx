import { ArrowUp, ArrowUpRight, BadgeCheck, Check, Clock3, FileText, FolderLock, Mic, Plus, ShieldCheck, UserRound, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link } from "wouter";
import { AccessReceipt } from "../components/AccessReceipt.tsx";
import { Screenshots } from "../components/Screenshots.tsx";
import { buttonClass, Chip, Wordmark } from "../components/ui.tsx";
import { network, useApp } from "../lib/app.tsx";
import { COMMANDS, USE_CASES } from "../lib/examples.ts";
import { explorer } from "../lib/format.ts";

import "./landing.css";

/** Marks from Simple Icons and cryptocurrency-icons, used to identify the technologies in Meridio. */
const TECHNOLOGIES = [
  ["stellar", "Stellar", "Access rules", "A smart contract decides which keys can open each folder, what they can do and when access ends. It never learns who you shared with."],
  ["circle", "USDC by Circle", "Payments", "A single transaction pays the seller, splits proceeds with any collaborators and grants the buyer access."],
  ["filecoin", "Filecoin", "Storage", "Two independent providers keep your encrypted files, and prove to a contract every day that they still have them. Each piece is named by its IPFS address, so your browser notices a changed one."],
  ["webauthn", "Passkeys", "Sign-in", "Your device signs approvals with a passkey. Your fingerprint or face stays on your device."],
] as const;

const COMPARED = [
  ["When access ends", "When you remember to remove them, or the company’s server does", "The contract on Stellar says no from the minute you chose, even if you’re offline"],
  ["Who decides who gets in", "The company, in its own database", "A public contract that nobody can change, not even us"],
  ["Where your files are", "With one company. If it closes your account, they’re gone", "With two independent providers on Filecoin. If our server is down, your browser gets them from there"],
  ["Who can read them", "Usually the company too", "Your device encrypts files first. For paid or rule-based access, two key services together can also decrypt them"],
  ["Who knows your contacts", "The company keeps the list", "When you share, Stellar only shows a one-time address, never who it belongs to. Buying is public"],
  ["Whether a file was changed", "You trust the company’s log", "The folder’s fingerprint is on Stellar, so a swapped file doesn’t match"],
  ["What an assistant can do", "Often anything in your account", "One job, in the folders you agreed to, for ten minutes. The contract refuses the rest"],
  ["Selling a file", "The platform takes the money and pays out later", "Payment, everyone’s share and access are one transaction"],
] as const;

const QUESTIONS = [
  ["Do I need a wallet, or any crypto?", "A passkey is enough. You can also use MetaMask or a Stellar wallet, and link several to one account. Meridio covers network fees. To try buying a file, choose “Add test money” in Settings."],
  ["How does my face open a Stellar account?", "Your device keeps a passkey, and your face unlocks it. That passkey owns a smart wallet on Stellar, so Stellar itself checks your approval. We never see your face or the key, and Apple or Google carries the passkey to your other devices."],
  ["What if I lose my phone?", "Sign in with the same passkey on another device, or with any other passkey or wallet you linked in Settings, and everything is there. You can also save a backup and a recovery key in Settings. They open your files even without your account. Lose all of it, and nobody can open your files, including us."],
  ["Can you read my files?", "Your device encrypts file names and contents before uploading them. Three key services each guard a part of the key, and none of them can open anything alone. For files you sell or open by a rule, two of them together can, so people get in while you’re offline. Meridio tells you before you agree."],
  ["Where are my files?", "Encrypted, with two storage providers on Filecoin and on our server. If our server is gone, your browser finds them through a public index and checks every piece against the hash on Stellar. The files themselves aren’t on a blockchain. This demo runs on test networks, so keep a copy of anything that matters."],
  ["How does the assistant know who I mean?", "Everybody picks a name when they join, and a contract on Stellar makes sure nobody else can take it. “Dr Mehta” finds dr-mehta. People you already share with come first. If several match, it asks which one, and if nobody does, it says so. It warns you when you haven’t shared with somebody before. Someone who isn’t on Meridio can get a link instead."],
  ["Which AI is it, and what does it see?", "It runs in your browser, so nothing you say or store is sent to an AI company. Fixed rules read your commands, which makes them predictable. Two small open models do the rest: Whisper turns speech into text, and MiniLM finds files by meaning. They’re downloaded once, when you first need them."],
  ["Can the assistant do something I didn’t ask for?", "It shows you the plan first. Once you agree, it gets a key that works for that one job in those folders, for ten minutes. If it tried anything else, the contract on Stellar would refuse. Paying and giving folders away always need your own passkey."],
  ["How does an AI agent buy a file?", "It opens the same sale link a person would. The link answers with the price using x402, an open way for programs to pay. The agent signs one payment, and the contract on Stellar takes the money and lets it in within one transaction. It needs no account here. A sale split between several people can only be bought on the page."],
  ["What happens when I remove someone?", "Key services stop releasing keys to them. Saved copies remain readable. For paid or token-based access, a saved key may also open updates until midnight UTC."],
  ["Can others see who I share with?", "No. Everyone you share with gets in under a one-time address that only they can recognise. Stellar shows that somebody has access, what they can do and when it ends. Buying a file and taking over a folder do show both accounts."],
  ["How is this different from an ordinary drive?", "An ordinary drive is one company: it holds your files, can usually read them, and decides who gets in. Here a contract on Stellar decides, and it ends access on time without anyone’s help. Two independent providers hold the encrypted files, so you aren’t stuck with one cloud. Nobody can change the rules afterwards, including us, and anyone can check that they’re kept."],
] as const;

export function Landing() {
  const { me } = useApp();
  const start = me?.name ? { href: "/drive", label: "Open my drive" } : { href: "/start", label: "Get your drive" };
  return (
    <div id="top" className="bg-card">
      <header className="absolute inset-x-0 top-0 z-10 mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Wordmark />
        <nav aria-label="On this page" className="flex items-center gap-7 text-[15px] font-medium">
          <a href="#delivery" className="max-sm:hidden hover:underline">Client delivery</a>
          <a href="#stellar" className="max-sm:hidden hover:underline">Why Stellar</a>
          <a href="#how" className="max-sm:hidden hover:underline">How it works</a>
          <a href="#questions" className="max-sm:hidden hover:underline">Questions</a>
          <Link href={me?.name ? "/drive" : "/start?returning"} className={buttonClass("secondary")}>{me?.name ? start.label : "Sign in"}</Link>
        </nav>
      </header>

      <main>
        <section className="flex min-h-[max(100svh,52rem)] flex-col items-center bg-[#b7aaee] bg-[url(/hero.avif)] bg-cover bg-bottom bg-no-repeat max-sm:bg-[length:auto_32rem] px-5 pt-[clamp(5.75rem,11.5vh,9rem)] text-center">
          <h1 className="max-w-4xl text-[clamp(2.75rem,min(7vw,9vh),5.5rem)] max-sm:text-[clamp(1.9rem,9.6vw,2.75rem)] font-bold leading-[0.98] tracking-[-0.055em] text-balance">Share drafts.<br />Get paid on delivery.</h1>
          <p className="mt-6 max-w-xl text-lg text-ink/80 text-balance">An encrypted drive for freelancers and creators. Set a review deadline and release the final files when your client pays in USDC on Stellar testnet.</p>
          <div className="mt-8 flex w-full max-w-2xl items-center gap-3 bg-white border border-ink p-2 max-sm:flex-col max-sm:items-stretch">
            <TypedCommand />
            <Link href={start.href} className={buttonClass("primary", "min-h-12 shrink-0 px-6 text-[15px]")}>{start.label}</Link>
          </div>
          <a href="#delivery" className="mt-4 inline-flex items-center gap-1 text-sm font-semibold underline underline-offset-4">See a client delivery <ArrowUpRight size={15} aria-hidden /></a>
        </section>

        <div className="landing-content">
          <div className="landing-body">
            <Feature id="delivery" label="01 · Review" title="Share a draft." accent="Set a deadline." picture={<SharingExample />}>
              You’re designing a logo. Give your client, Rahul, a week to review the concepts. Share just the drafts folder and keep the source files private. Try changing his permissions here.
            </Feature>
            <Feature flip label="02 · Checkout" title="Price the final files." accent="Send one link." picture={<SalePicture />}>
              Once Rahul approves a concept, put the original artwork and exports in a separate folder. Set a price in USDC and send the checkout link. If you worked with another creator, you can split the payment.
            </Feature>
            <Feature label="03 · Delivery" title="You get paid." accent="Your client gets the files." picture={<DeliveryExample />}>
              One Stellar transaction sends you the payment and unlocks the files for Rahul, even if you’re offline. He can open them from his receipt. Select View on Stellar to verify this 2 USDC test purchase.
            </Feature>
            <Feature flip label="Assistant" title="Say what you need." accent="Check the plan." picture={<PlanPicture />}>
              Type or say a Meridio username like @rahul. A Stellar contract connects that name to the right account. Review the file, recipient and deadline before the assistant can share anything.
            </Feature>
            <Feature label="History" title="Check a copy." accent="Find its version." picture={<HistoryPicture />}>
              A client sends back a proof with comments. Match it to the version you shared by checking the file on your device.
            </Feature>
            <UseCases />
            <Technology />
            <section id="how" className="landing-row landing-info">
              <Heading label="How it works" title="What happens" accent="to your file?" />
              <ol className="grid gap-7">
                <Happens number={1} title="Your device encrypts it">File names and contents are encrypted before anything leaves your browser. Two providers on Filecoin keep the scrambled pieces.</Happens>
                <Happens number={2} title="The folder key is split up">Your recipient gets one part in a one-time pass that only they can find. Three key services guard the rest, and any two are enough.</Happens>
                <Happens number={3} title="Stellar checks access">When someone opens a file, each key service asks Stellar first and only then hands over its part.</Happens>
                <Happens number={4} title="Access ends">Key services stop releasing keys when access ends. Recipients can keep copies they already saved.</Happens>
              </ol>
            </section>
            <Screenshots />
            <Questions />
          </div>
        </div>
        <section className="landing-close">
          <h2>Ready to share your first draft?</h2>
          <Link href={start.href} className={buttonClass("primary", "mt-7 min-h-13 gap-4 px-6 text-base")}>
            {start.label} <ArrowUpRight size={19} aria-hidden />
          </Link>
        </section>
      </main>
      <footer className="bg-ink text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-5 px-5 py-7 sm:px-8">
          <div className="flex items-center gap-4">
            <a href="#top" className="flex" aria-label="Meridio home"><Wordmark /></a>
            <span className="border-l border-white/25 pl-4 text-sm text-white/70">Stellar testnet</span>
          </div>
          <nav aria-label="Footer" className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm font-medium text-white/80 sm:w-auto sm:gap-6">
            <a href="#how" className="hover:text-white">How it works</a>
            <a href="#questions" className="hover:text-white">FAQ</a>
            <a href={explorer("contract", network.drive)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-white">Stellar Expert <ArrowUpRight size={15} aria-hidden /></a>
            <a href="#top" className="inline-flex min-h-9 items-center gap-2 text-white"><span className="max-sm:sr-only">Back to top</span><ArrowUp size={17} aria-hidden /></a>
          </nav>
        </div>
      </footer>
    </div>
  );
}

const TYPING = 38;
const READING = 2600;

/** Types out things people can say. The page works the same without it, so it stands still for people who want less motion. */
function TypedCommand() {
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(COMMANDS[0]!.length);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const done = length === COMMANDS[at]!.length;
    const timer = setTimeout(() => {
      if (!done) return setLength(length + 1);
      setAt((at + 1) % COMMANDS.length);
      setLength(0);
    }, done ? READING : TYPING);
    return () => clearTimeout(timer);
  }, [at, length]);
  return (
    <div aria-label={`For example: ${COMMANDS.join(". ")}`} role="img" className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-3 text-left">
      <Mic size={19} className="shrink-0 text-action" aria-hidden />
      <span className="min-w-0 flex-1 truncate max-sm:text-sm">{COMMANDS[at]!.slice(0, length)}<span className="ml-px inline-block h-[1.1em] w-0.5 translate-y-[0.2em] bg-action" /></span>
    </div>
  );
}

interface HeadingProps {
  label: string;
  title: string;
  accent: string;
}

function Heading({ label, title, accent }: HeadingProps) {
  return (
    <div>
      <span className="landing-label">{label}</span>
      <h2>{title}<br /><span>{accent}</span></h2>
    </div>
  );
}

function Feature({ id, children, picture, flip, ...heading }: HeadingProps & { id?: string; children: ReactNode; picture: ReactNode; flip?: boolean }) {
  return (
    <section id={id} className={flip ? "landing-row landing-feature reverse" : "landing-row landing-feature"}>
      <div>
        <Heading {...heading} />
        <p className="landing-copy">{children}</p>
      </div>
      <div className="landing-example">{picture}</div>
    </section>
  );
}

function Options({ label, values, choice, select }: { label: string; values: string[]; choice: string; select: (value: string) => void }) {
  return (
    <div role="group" aria-label={label} className="landing-options">
      {values.map((value) => (
        <button key={value} type="button" aria-pressed={choice === value} onClick={() => select(value)}>{value}</button>
      ))}
    </div>
  );
}

function SharingExample() {
  const [role, setRole] = useState("Viewer");
  const [duration, setDuration] = useState("1 week");
  return (
    <figure>
      <figcaption className="example-line pt-0!">
        <span className="inline-flex items-center gap-2 font-semibold"><FolderLock size={19} aria-hidden />Logo drafts</span>
        <span className="text-sm text-muted">Sample invitation</span>
      </figcaption>
      <div className="example-line">
        <span className="inline-flex items-center gap-2"><UserRound size={17} aria-hidden />Rahul</span>
        <Options label="Example role" values={["Viewer", "Editor"]} choice={role} select={setRole} />
      </div>
      <div className="example-line border-0!">
        <span className="inline-flex items-center gap-2"><Clock3 size={17} aria-hidden />Access for</span>
        <Options label="Example duration" values={["1 hour", "1 day", "1 week"]} choice={duration} select={setDuration} />
      </div>
      <p className="bg-action-soft px-4 py-3 text-[15px] text-action" aria-live="polite">
        Rahul can {role === "Viewer" ? "read files" : "view and add files"} for {duration}.
      </p>
    </figure>
  );
}

/** In each one: what you would say, and the ticket that comes out of it. */
const UseCases = () => (
  <section id="uses" className="landing-uses">
    <div className="uses-heading">
      <Heading label="Use cases" title="More ways to use" accent="your encrypted drive" />
      <p className="landing-copy">Collect a signed contract, share private documents or sell a digital download. Choose who gets access and for how long.</p>
    </div>
    <ul>
      {USE_CASES.map(({ picture, title, say, ends, gets, then }) => (
        <li key={picture}>
          <div className="uses-scene">
            <img src={`/uses/${picture}.avif`} alt="" loading="lazy" decoding="async" />
            <p className="uses-say"><Mic size={17} aria-hidden />{say}</p>
            <div className="ticket uses-ticket">
              <p><span>{ends[0]}</span>{ends[1]}</p>
              <p>{gets}</p>
            </div>
          </div>
          <h3>{title}</h3>
          <p>{then}</p>
        </li>
      ))}
    </ul>
  </section>
);

function Technology() {
  return (
    <section id="stellar" className="landing-tech">
      <div className="landing-row">
        <Heading label="Why Stellar" title="Other drives ask for trust." accent="This one shows proof." />
        <p className="landing-copy">Who may open a file, until when and for how much is written in a contract on Stellar. Anyone can check it, nobody can bend it, and your files stay private.</p>
      </div>
      <table className="landing-compared">
        <thead><tr><td /><th scope="col">An ordinary drive</th><th scope="col">Meridio</th></tr></thead>
        <tbody>
          {COMPARED.map(([what, ordinary, meridio]) => (
            <tr key={what}><th scope="row">{what}</th><td><X size={17} aria-hidden />{ordinary}</td><td><Check size={17} aria-hidden />{meridio}</td></tr>
          ))}
        </tbody>
      </table>
      <div className="tech-grid">
        {TECHNOLOGIES.map(([logo, name, lead, detail]) => (
          <article key={logo}>
            <h3 className="flex items-center gap-3 text-xl font-semibold tracking-tight">
              <img src={`/logos/${logo}.svg`} alt="" width={27} height={27} className="size-7 object-contain" />{name}
            </h3>
            <p className="mt-6 mb-2 font-semibold">{lead}</p>
            <p className="text-[15px] leading-relaxed text-muted">{detail}</p>
          </article>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-5 border-t border-line px-6 py-6 text-[15px] sm:px-8">
        <h3 className="font-semibold">Testnet contracts</h3>
        {([["Drive", network.drive], ["Directory", network.directory]] as const).map(([name, address]) => (
          <a key={name} href={explorer("contract", address)} className="inline-flex items-center gap-2 hover:text-action hover:underline" target="_blank" rel="noreferrer">
            {name}<span className="font-mono text-xs text-muted">{address.slice(0, 6)}…{address.slice(-5)}</span><ArrowUpRight size={16} aria-hidden />
          </a>
        ))}
      </div>
    </section>
  );
}

function Questions() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="questions" className="landing-row landing-info">
      <Heading label="FAQ" title="Hard questions," accent="straight answers" />
      <div className="divide-y divide-line">
        {QUESTIONS.map(([question, answer], index) => (
          <div key={question}>
            <h3>
              <button type="button" aria-expanded={open === index} aria-controls={`faq-${index}`} onClick={() => setOpen(open === index ? null : index)}
                className="flex w-full items-center justify-between gap-4 py-5 text-left text-lg font-medium tracking-tight">
                {question}<Plus size={19} aria-hidden className={open === index ? "shrink-0 rotate-45 transition-transform" : "shrink-0 transition-transform"} />
              </button>
            </h3>
            <p id={`faq-${index}`} hidden={open !== index} className="pr-6 pb-6 leading-relaxed text-muted">{answer}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

const PlanPicture = () => (
  <div className="grid gap-4">
    <p className="text-sm text-muted">Sample request</p>
    <p className="border-b border-line pb-4">Share my logo drafts with @rahul until Friday</p>
    <p className="text-xl font-semibold tracking-tight">Share with Rahul</p>
    <p className="border border-action bg-action-soft px-4 py-2.5"><strong className="block font-semibold">Logo drafts</strong><span className="text-[13px] text-muted">Folder in My drive · Can view until Friday</span></p>
    <p className="flex gap-2 bg-ticket px-3.5 py-2.5 text-sm"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-stamp" />The assistant’s key expires 10 minutes after approval.</p>
    <p className="text-right text-sm font-semibold text-action">Waiting for your approval</p>
  </div>
);

function SalePicture() {
  const [price, setPrice] = useState("2 USDC");
  const amount = Number.parseInt(price, 10);
  return (
    <figure>
      <figcaption className="flex flex-wrap items-center justify-between gap-2"><span className="inline-flex items-center gap-2 font-semibold"><FileText size={19} aria-hidden />Final logo files</span><span className="text-sm text-muted">Example split</span></figcaption>
      <div className="example-line mt-2">
        <span>Price</span>
        <Options label="Example price" values={["2 USDC", "5 USDC", "10 USDC"]} choice={price} select={setPrice} />
      </div>
      <dl aria-live="polite" aria-atomic="true" className="grid gap-4 pt-5 text-[15px]">
        {([["Priya", 70], ["Sam", 30]] as const).map(([name, percent]) => (
          <div key={name} className="flex justify-between gap-3">
            <dt>{name} <span className="text-muted">{percent}%</span></dt>
            <dd className="font-semibold tabular-nums">{(amount * percent / 100).toFixed(2)} USDC</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 flex h-2 overflow-hidden bg-gold" aria-hidden><span className="w-[70%] bg-action" /></div>
    </figure>
  );
}

// A completed single-seller testnet purchase, independent of the adjustable split above.
const DeliveryExample = () => (
  <div className="grid gap-3">
    <p className="text-sm font-medium text-muted">Example receipt · Single seller</p>
    <AccessReceipt name="Final files" role="viewer" paid="2 USDC" until={1800069194}
      transactions={[{ recipient: "creator-a68017d6", tx: "8c467d80f30b48b52bcbea7d8678cfe9dc10f90e2ef56c67bb5b65d2e3c5424d" }]} />
  </div>
);

const HistoryPicture = () => (
  <div className="grid gap-4">
    <p className="flex flex-wrap items-baseline justify-between gap-2 text-xl font-semibold tracking-tight">Logo concepts.pdf<span className="text-sm font-normal tracking-normal text-muted">Sample history</span></p>
    <Chip tone="good"><BadgeCheck size={16} />Unchanged. It’s exactly version 2</Chip>
    <ol className="divide-y divide-line text-sm">
      {[["ada", "saved version 2", "12 Dec"], ["ada", "shared with Rahul until 31 Dec", "11 Dec"], ["ada", "saved version 1", "11 Dec"]].map(([who, did, when]) => (
        <li key={did} className="flex justify-between gap-4 py-3"><span><strong className="font-semibold">{who}</strong> {did}</span><span className="text-muted">{when}</span></li>
      ))}
    </ol>
  </div>
);

function Happens({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[2.75rem_1fr] gap-5">
      <span className="grid size-11 place-items-center bg-gold text-lg font-bold" aria-hidden>{number}</span>
      <div><h3 className="text-lg font-semibold tracking-tight">{title}</h3><p className="mt-1 leading-relaxed text-muted">{children}</p></div>
    </li>
  );
}
