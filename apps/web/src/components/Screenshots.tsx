import { X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

const SCREENSHOTS = [
  ["drive", "Your drive", "Folders, files, and a reminder before somebody’s access ends."],
  ["share", "Share with a person, a team or a link", "Choose what they can do and when it ends."],
  ["assistant", "Agree to what the assistant does", "It shows its plan, and what its key can’t do."],
  ["access", "See who can open what", "End it early or give them another week."],
  ["history", "Check a copy", "Find out which version you were sent."],
  ["team", "Share with a team", "People who join or leave get or lose its folders."],
  ["sell", "Sell a folder", "Split the price with whoever helped."],
  ["buy", "Buy with USDC", "Payment and access happen in one step on Stellar."],
] as const;

/** The launch video, then pictures of the app. A picture that's clicked grows out of its place in the page, and goes back there when it's closed. */
export function Screenshots() {
  const [open, setOpen] = useState<{ file: string; title: string; from: HTMLElement }>();
  return (
    <section id="screenshots" className="landing-gallery" aria-labelledby="screenshots-heading">
      <h2 id="screenshots-heading">Inside Meridio</h2>
      <LaunchVideo />
      <div className="landing-gallery-grid">
        {SCREENSHOTS.map(([file, title, detail]) => (
          <figure key={file}>
            <button type="button" aria-label={`Enlarge: ${title}`} onClick={({ currentTarget }) => setOpen({ file, title, from: currentTarget.querySelector("img")! })}>
              <img src={`/screenshots/${file}.webp`} alt={`Screenshot: ${title}`} loading="lazy" decoding="async" />
            </button>
            <figcaption><strong>{title}</strong>{detail}</figcaption>
          </figure>
        ))}
      </div>
      {open && <Enlarged {...open} onClose={() => setOpen(undefined)} />}
    </section>
  );
}

/** The poster has a play button drawn in its centre, so the browser's own controls wait until it's playing. */
function LaunchVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  return (
    <div className="landing-video">
      <div>
        <video ref={ref} src="/launch.mp4" poster="/launch.webp" width={1280} height={720} controls={started} onPlay={() => setStarted(true)} playsInline preload="none" aria-label="Meridio in two minutes, with captions" />
        {!started && <button type="button" aria-label="Play the two-minute video" onClick={() => void ref.current!.play().then(() => ref.current!.focus())} />}
      </div>
    </div>
  );
}

function Enlarged({ file, title, from, onClose }: { file: string; title: string; from: HTMLElement; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const move = (direction: "normal" | "reverse") => {
    const dialog = ref.current!;
    dialog.getAnimations().forEach((animation) => animation.cancel());
    const [small, large] = [from.getBoundingClientRect(), dialog.getBoundingClientRect()];
    const timing: KeyframeAnimationOptions = { direction, fill: "both", easing: "cubic-bezier(.65, 0, .35, 1)", duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 340 };
    dialog.animate([{ opacity: 0 }, { opacity: 1 }], { ...timing, pseudoElement: "::backdrop" });
    return dialog.animate([{ transform: `translate(${small.x - large.x}px, ${small.y - large.y}px) scale(${small.width / large.width})` }, { transform: "none" }], timing).finished;
  };
  useLayoutEffect(() => {
    ref.current!.showModal();
    from.style.visibility = "hidden";
    move("normal").catch(() => undefined); // It's cut short when somebody closes it at once.
    return () => void (from.style.visibility = "");
  }, []);
  // Closing twice cancels the first way back, and the second one finishes.
  const close = () => void move("reverse").then(onClose, () => undefined);
  return (
    <dialog ref={ref} className="landing-enlarged" aria-label={title} onCancel={(event) => (event.preventDefault(), close())} onClick={(event) => event.target === ref.current && close()}>
      <img src={`/screenshots/${file}.webp`} alt={`Screenshot: ${title}`} />
      <button type="button" onClick={close} aria-label="Close"><X size={20} aria-hidden /></button>
    </dialog>
  );
}
