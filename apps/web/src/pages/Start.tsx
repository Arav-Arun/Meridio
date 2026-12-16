import { isName } from "@meridio/core";
import { Fingerprint, LoaderCircle, Wallet } from "lucide-react";
import { type FormEvent, useDeferredValue, useState } from "react";
import { Link, Redirect, useSearchParams } from "wouter";
import { Button, ErrorNote, Field, inputClass, Wordmark } from "../components/ui.tsx";
import { WalletDialog } from "../components/WalletDialog.tsx";
import { drive, useAction, useApp, useLoad } from "../lib/app.tsx";
import { afterSignIn, otherSignIn } from "../lib/sign-in.ts";
import type { Connected } from "../lib/wallets/index.ts";
import { canUsePasskeys, createPasskey, findPasskey, hasPasskeyHere } from "../lib/wallets/passkey.ts";

export function Start() {
  const { me, waitingFor } = useApp();
  const [params] = useSearchParams();
  const next = params.get("next");
  if (me?.name) return <Redirect to={afterSignIn(next)} replace />;
  return (
    <div className="grid min-h-dvh bg-card lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative m-4 hidden overflow-hidden rounded-2xl bg-[url(/start.webp)] bg-cover bg-bottom lg:block">
        <p className="absolute inset-x-0 top-[16%] px-10 text-center text-[clamp(36px,4vw,64px)] font-bold leading-[1.02] tracking-[-0.05em]">Your files.<br />Your rules.</p>
      </aside>
      <main className="mx-auto flex w-full max-w-[480px] flex-col justify-center px-6 py-10">
        <Link href="/" className="mb-9 w-fit"><Wordmark /></Link>
        {me === undefined ? <div className="grid gap-5"><ErrorNote error={waitingFor} /><p role="status" className="flex items-center gap-2 text-sm text-muted"><LoaderCircle size={16} className="animate-spin" aria-hidden />Looking for your drive</p></div> : me ? <ChooseName /> : <SignIn next={next} />}
      </main>
    </div>
  );
}

function SignIn({ next }: { next: string | null }) {
  const alternate = otherSignIn(location.hostname, next);
  const { signIn } = useApp();
  const { busy, error, run } = useAction();
  const [choosing, setChoosing] = useState(false);
  const been = hasPasskeyHere();
  const [first, second] = been ? [findPasskey, createPasskey] : [createPasskey, findPasskey];
  const use = (connect: () => Promise<Connected>) => {
    setChoosing(false);
    void run(() => signIn(connect));
  };
  return (
    <>
      <h1 className="text-4xl font-bold tracking-[-0.045em]">Sign in to Meridio</h1>
      <p className="mt-3 text-muted">Your passkey or connected wallet controls a smart account on Stellar. Meridio covers network fees.</p>
      <p className="mt-3 text-sm text-muted">You’re on Stellar testnet. Use sample files and test money only.</p>
      <div className="mt-8 grid gap-2.5">
        {canUsePasskeys() && <Button variant="primary" className="min-h-12 text-[15px]" busy={busy} onClick={() => use(first)}><Fingerprint size={19} aria-hidden />Continue with Face ID or fingerprint</Button>}
        <Button className="min-h-12 text-[15px]" disabled={busy} onClick={() => setChoosing(true)}><Wallet size={18} aria-hidden />Connect a wallet</Button>
      </div>
      {canUsePasskeys() && <p className="mt-5 text-center text-sm text-muted">{been ? "Somebody else?" : "Been here before?"} <button type="button" disabled={busy} onClick={() => use(second)} className="font-semibold text-action underline underline-offset-2">{been ? "Make a new account" : "Use your saved passkey"}</button></p>}
      <p role="status" className="mt-5 min-h-5 text-center text-sm text-muted">{busy && "Follow the prompts from your device. Setting up takes a few seconds."}</p>
      <ErrorNote error={error} />
      {alternate && (
        <p className="text-center text-sm text-muted [overflow-wrap:anywhere]">
          Created your account on {alternate.hostname}?{" "}
          <a className="font-semibold text-action underline underline-offset-2" href={alternate.href} rel="noreferrer">Sign in there</a>
        </p>
      )}
      {choosing && <WalletDialog onPick={use} onClose={() => setChoosing(false)} />}
    </>
  );
}

function ChooseName() {
  const { claimName, signOut } = useApp();
  const [typed, setTyped] = useState("");
  const { busy, error, run } = useAction();
  const name = useDeferredValue(typed);
  const { data: taken, error: checkError } = useLoad(isName(name) ? `taken:${name}` : null, () => drive.nameTaken(name));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(() => claimName(typed));
  };
  const hint = !isName(name) ? "3 to 24 letters, numbers or dashes." : taken === undefined ? <span className="inline-flex items-center gap-1.5"><LoaderCircle size={13} className="animate-spin" aria-hidden />Checking</span> : taken ? <span className="text-danger">Somebody has that name. Try another.</span> : <span className="text-private">{name} is free.</span>;
  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <div><h1 className="text-4xl font-bold tracking-[-0.045em]">Choose your name</h1><p className="mt-3 text-muted">People type it to share files with you. It’s public and can’t be changed.</p></div>
      <Field label="Name" hint={<span aria-live="polite">{hint}</span>}>
        <input className={`${inputClass} text-base`} value={typed} onChange={(event) => setTyped(event.target.value.toLowerCase())} autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={24} autoFocus />
      </Field>
      <ErrorNote error={error ?? checkError} />
      <Button type="submit" variant="primary" className="min-h-12 text-[15px]" busy={busy} disabled={typed !== name || taken !== false || Boolean(checkError)}>{busy ? "Making your drive" : "Make my drive"}</Button>
      <button type="button" disabled={busy} onClick={() => void signOut()} className="self-center text-sm font-semibold text-action underline underline-offset-2">Sign in another way</button>
    </form>
  );
}
