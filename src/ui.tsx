import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { errorText } from "./api";
import { Icon, type IconName } from "./icons";
import { reducedMotion } from "./slide";

export const MIN_PASSWORD = 12;

/** With `pressed` it is a switch: the icon is filled while it is on. */
export function IconButton(props: {
  icon: IconName;
  label: string;
  onClick: () => void;
  className?: string;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      className={`icon ${props.className ?? ""}`}
      aria-label={props.label}
      aria-pressed={props.pressed}
      title={props.label}
      onClick={props.onClick}
    >
      <Icon name={props.icon} filled={props.pressed} />
    </button>
  );
}

/** A full-window screen with a back button. Escape also goes back. */
export function Page(props: { title?: string; onBack: () => void; actions?: ReactNode; children: ReactNode }) {
  const { title, onBack } = props;
  const main = useRef<HTMLElement>(null);

  // Before paint, so the page slides in already at its top.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    // Moves keyboard and screen reader users along, unless a field took focus.
    if (!main.current?.contains(document.activeElement)) main.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Then Escape only closes the dialog or list.
      if (!document.querySelector("dialog[open], select:open")) onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  return (
    <>
      <header className="topbar">
        <IconButton icon="back" label="Back" onClick={onBack} />
        {title && <h1>{title}</h1>}
        <div className="topbar-actions">{props.actions}</div>
      </header>
      <main className="page" ref={main} tabIndex={-1} aria-label={title}>
        {props.children}
      </main>
    </>
  );
}

const MODAL_LEAVES_MS = 170;

/**
 * Fades out a copy of a dialog that is about to be removed. Dialogs close by
 * being taken off the page, wherever that is decided, so there is nothing left
 * to animate: this leaves a lifeless copy in its place for a moment. A copy
 * holds no typed text, because copying an element does not copy what was typed.
 */
function fadeOutCopy(dialog: HTMLDialogElement) {
  if (!dialog.open || reducedMotion()) return;
  const box = dialog.getBoundingClientRect();
  const ghost = dialog.cloneNode(true) as HTMLDialogElement;
  ghost.classList.add("modal-ghost");
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  ghost.removeAttribute("aria-labelledby");
  ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  const shade = document.createElement("div");
  shade.className = "modal-shade";
  document.body.append(shade, ghost);
  // Lists inside keep the place they were scrolled to.
  const [from, to] = [dialog.querySelectorAll("*"), ghost.querySelectorAll("*")];
  from.forEach((el, i) => el.scrollTop > 0 && to[i] && (to[i].scrollTop = el.scrollTop));
  const timing = { duration: MODAL_LEAVES_MS, easing: "cubic-bezier(0.5, 0, 0.8, 0.4)", fill: "forwards" as const };
  shade.animate([{ opacity: 1 }, { opacity: 0 }], timing);
  const gone = () => {
    ghost.remove();
    shade.remove();
  };
  ghost.animate([{ opacity: 1 }, { opacity: 0, scale: 0.95, translate: "0 10px" }], timing).finished.then(gone, gone);
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Runs while the dialog is still on the page, just before it is taken off.
  useLayoutEffect(() => {
    const dialog = ref.current;
    return () => void (dialog && fadeOutCopy(dialog));
  }, []);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // Opening focuses the close button, and autoFocus has no effect before that.
    dialog?.querySelector<HTMLInputElement>("form input, input[type=search]")?.focus();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="modal-head">
        <h2 id={titleId}>{title}</h2>
        <IconButton icon="close" label="Close" onClick={onClose} />
      </header>
      {children}
    </dialog>
  );
}

const RADIUS = 20;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Seconds left as a ring. `RingGradient` must be on the page once. */
export function Ring({ left, period, done }: { left: number; period: number; done?: boolean }) {
  return (
    <span className={left <= 5 && !done ? "ring ending" : "ring"} aria-hidden="true">
      <svg viewBox="0 0 48 48">
        <circle className="track" cx="24" cy="24" r={RADIUS} />
        <circle
          className="value"
          cx="24"
          cy="24"
          r={RADIUS}
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - left / period)}
        />
      </svg>
      <span>{done ? <Icon name="check" /> : Math.ceil(left)}</span>
    </span>
  );
}

/** The colors are set in the stylesheet, as they differ between themes. */
export function RingGradient() {
  return (
    <svg className="defs" aria-hidden="true">
      <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
        <stop className="ring-from" offset="0" />
        <stop className="ring-to" offset="1" />
      </linearGradient>
    </svg>
  );
}

type FieldProps = { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>;

export function Field({ label, hint, ...input }: FieldProps) {
  const hintId = useId();
  return (
    <label className="field">
      <span>{label}</span>
      <input
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-describedby={hint ? hintId : undefined}
        {...input}
      />
      {hint && <small id={hintId}>{hint}</small>}
    </label>
  );
}

/**
 * Inputs are uncontrolled and read on submit, then cleared, so passwords and
 * keys never sit in React state.
 */
export function SecretForm({
  submit,
  busyLabel,
  onSubmit,
  onPhase,
  children,
}: {
  submit: string;
  busyLabel?: string;
  /** `readAll` gives every value of a name, such as the checkboxes that are ticked. */
  onSubmit: (read: (name: string) => string, readAll: (name: string) => string[]) => Promise<void>;
  /** Told when work starts, and how it ended. */
  onPhase?: (phase: "busy" | "failed" | "idle") => void;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError("");
    onPhase?.("busy");
    try {
      await onSubmit(
        (name) => String(data.get(name) ?? ""),
        (name) => data.getAll(name).map(String),
      );
      form.reset();
      onPhase?.("idle");
    } catch (e) {
      onPhase?.("failed");
      setError(errorText(e));
      const secrets = form.querySelectorAll<HTMLInputElement>('input[type="password"]');
      secrets.forEach((input) => (input.value = ""));
      secrets[0]?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handle}>
      {children}
      <ErrorText text={error} />
      <button className="primary" disabled={busy}>
        {busy ? (busyLabel ?? "Working…") : submit}
      </button>
    </form>
  );
}

/** Matches the `toast-out` animation. */
const TOAST_LEAVES_MS = 220;

export interface Message {
  text: string;
  /** Goes up with every message, so the same words twice are two messages. */
  turn: number;
}

/**
 * A short message that slides up from the bottom edge and back down. An empty
 * `text` takes it away. Every new message slides in afresh.
 */
export function Toast({ message, className }: { message: Message; className: string }) {
  const { text, turn } = message;
  const [shown, setShown] = useState({ text: "", leaving: false, turn: 0 });

  useEffect(() => {
    if (text) {
      setShown({ text, leaving: false, turn });
      return;
    }
    // Keeps the words on screen while it slides away.
    setShown((now) => (now.text ? { ...now, leaving: true } : now));
    const timer = setTimeout(() => setShown((now) => (now.text ? { ...now, text: "", leaving: false } : now)), TOAST_LEAVES_MS);
    return () => clearTimeout(timer);
  }, [text, turn]);

  return (
    <div role="status">
      <div key={shown.turn} className={`${className}${shown.leaving ? " leaving" : ""}`} hidden={!shown.text}>
        {shown.text}
      </div>
    </div>
  );
}

export function ErrorText({ text }: { text: string }) {
  return (
    <p className="error" role="alert">
      {text}
    </p>
  );
}

export function checkNewPassword(password: string, repeat: string) {
  if ([...password].length < MIN_PASSWORD) throw `Use at least ${MIN_PASSWORD} characters.`;
  if (password !== repeat) throw "The two passwords don't match.";
}
