import { ChevronLeft, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { type ButtonHTMLAttributes, Fragment, type MouseEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { menuPosition } from "../lib/drive-view.ts";
import { explain } from "../lib/errors.ts";
import { cx } from "../lib/format.ts";

type Variant = "primary" | "secondary" | "quiet" | "danger";

const VARIANT: Record<Variant, string> = {
  primary: "btn-action",
  secondary: "btn-secondary",
  quiet: "text-ink hover:bg-ink/5",
  danger: "btn-danger",
};

/** A button's look, for links that should match the buttons beside them. */
export const buttonClass = (variant: Variant = "secondary", className?: string): string =>
  cx(
    "inline-flex min-h-10 items-center justify-center gap-2 px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-55",
    VARIANT[variant],
    className,
  );

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  busy?: boolean;
}

export function Button({ variant, busy = false, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button {...rest} type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={buttonClass(variant, className)}>
      {busy && <LoaderCircle size={16} className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/** Two actions side by side. On a phone they share the width, so they never wrap. */
export const ButtonPair = ({ children }: { children: ReactNode }) => <div className="flex gap-2 max-sm:*:flex-auto max-sm:*:px-2 max-sm:*:whitespace-nowrap">{children}</div>;

interface DialogProps {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}

/** Allow wrapping at separators without changing the name copied from the page. */
export function FileName({ name }: { name: string }) {
  return name.split(/(?<=_)/).map((part, index) => <Fragment key={index}>{index > 0 && <wbr />}{part}</Fragment>);
}

/** What a <dialog> needs to open as a modal, and to close with Escape or a click beside it. */
export function useModal(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBeside = useRef(false);
  useEffect(() => ref.current?.showModal(), []);
  return {
    ref,
    onClose,
    // Selecting text can end beside the box, and that mustn't throw away what was typed.
    onPointerDown: ({ target }: MouseEvent) => void (pressedBeside.current = target === ref.current),
    onClick: ({ target }: MouseEvent) => {
      if (pressedBeside.current && target === ref.current) onClose();
    },
  };
}

/** A modal built on the browser's own <dialog>, which handles the focus. */
export function Dialog({ title, onClose, children, wide = false }: DialogProps) {
  const modal = useModal(onClose);
  const titleId = useId();
  return (
    <dialog
      {...modal}
      aria-labelledby={titleId}
      className={cx("m-auto w-[calc(100%-2rem)] border border-ink bg-card p-0 text-ink", wide ? "max-w-3xl" : "max-w-lg")}
    >
      <div className="flex flex-col gap-4 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="min-w-0 break-words text-2xl font-semibold tracking-[-0.03em]">{title}</h2>
          <button type="button" onClick={onClose} className="p-1.5 text-muted hover:bg-ink/5 hover:text-ink" aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const { title, detail } = explain(error);
  return (
    <div role="alert" className="flex gap-2 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">
      <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
      <p><span className="font-semibold">{title}.</span> {detail}</p>
    </div>
  );
}

/** An empty place, with the folder from the front page instead of a blank. */
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 border border-ink bg-lilac px-6 pt-8 pb-11 text-center">
      <img src="/folder.webp" alt="" width={148} height={148} />
      <h2 className="text-2xl font-bold tracking-[-0.035em]">{title}</h2>
      {children && <div className="flex max-w-sm flex-col items-center gap-5 text-[15px] text-ink/75">{children}</div>}
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-14 animate-pulse bg-line/60" />)}
    </div>
  );
}

/** A small menu that closes when something in it is chosen or the focus moves away. */
export function Menu({ label, icon, children, className }: { label: string; icon: ReactNode; children: ReactNode; className?: string }) {
  const root = useRef<HTMLDetailsElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const details = root.current!;
    const menu = panel.current!;
    const trigger = details.querySelector("summary")!;
    const workspace = details.closest(".workspace");
    const header = workspace?.querySelector("header");
    const nav = workspace?.querySelector(":scope > nav");
    const place = () => {
      const anchor = trigger.getBoundingClientRect();
      const top = (header?.getBoundingClientRect().bottom ?? 0) + 8;
      const bottom = innerHeight - (nav?.clientHeight ?? 0) - 8;
      if (anchor.bottom < top || anchor.top > bottom) {
        details.open = false;
        return;
      }
      const position = menuPosition(anchor, menu.offsetWidth, menu.scrollHeight + 2, {
        width: document.documentElement.clientWidth, top, bottom,
      });
      menu.style.maxHeight = position.maxHeight + "px";
      menu.style.top = position.top + "px";
      menu.style.left = position.left + "px";
    };
    const outside = (event: Event) => {
      if (!details.contains(event.target as Node)) details.open = false;
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  return (
    <details ref={root} onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}
    >
      <summary aria-label={label} className={cx("list-none [&::-webkit-details-marker]:hidden", className)}>{icon}</summary>
      <div ref={panel}
        className={cx("fixed z-40 grid w-60 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain border border-ink bg-card p-1.5 shadow-lg", !open && "invisible")}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("a,button")) event.currentTarget.closest("details")!.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}

const MENU_ITEM = "flex max-sm:min-h-11 items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-action-soft disabled:opacity-50";

export function MenuItem({ icon, danger = false, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: ReactNode; danger?: boolean }) {
  return <button {...rest} type="button" className={cx(MENU_ITEM, danger && "text-danger hover:bg-danger-soft")}>{icon}{children}</button>;
}

export function MenuLink({ icon, href, children }: { icon: ReactNode; href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer noopener" className={MENU_ITEM}>{icon}{children}</a>;
}

export function Chip({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "good" | "warn" }) {
  const colors = { plain: "bg-action-soft text-action", good: "bg-private-soft text-private", warn: "bg-warn-soft text-warn" };
  return <span className={cx("inline-flex items-center gap-1.5 px-2.5 py-1 text-[13px]", colors[tone])}>{children}</span>;
}

/** Choices where exactly one is picked. */
export function Picker<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: readonly (readonly [T, string])[]; onPick: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className={cx("border border-ink", options.length === 6 ? "grid grid-cols-3 sm:grid-cols-6" : "flex flex-wrap")}>
      {options.map(([option, name]) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === value}
          onClick={() => onPick(option)}
          className={cx("min-h-10 flex-1 whitespace-nowrap px-1.5 py-2 text-[13px] font-medium", option === value ? "bg-ink text-white" : "text-muted hover:text-ink")}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
      {label}
      {children}
      {hint && <span className="text-[13px] font-normal text-muted">{hint}</span>}
    </label>
  );
}

export const inputClass =
  "w-full min-w-0 border border-ink bg-white px-3.5 py-2.5 text-sm font-normal text-ink placeholder:text-muted/70 focus:border-action focus:outline-none focus:ring-4 focus:ring-action/10";

export function BackLink({ href, children = "Back" }: { href: string; children?: ReactNode }) {
  return (
    <Link href={href} className="inline-flex min-h-9 items-center gap-1 self-start py-1.5 pr-3 text-sm font-medium text-muted hover:text-ink">
      <ChevronLeft size={17} aria-hidden />{children}
    </Link>
  );
}

/** Meridio's mark takes the color of the text around it. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2 text-[21px] font-bold leading-none tracking-[-0.04em]", className)}>
      <span aria-hidden className="inline-block h-[0.95em] w-[1.05em] bg-current [mask:url(/mark.svg)_center/contain_no-repeat]" />
      Meridio
    </span>
  );
}
