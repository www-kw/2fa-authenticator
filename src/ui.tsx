import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { errorText } from "./api";
import { Icon, type IconName } from "./icons";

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

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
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

export function RingGradient() {
  return (
    <svg className="defs" aria-hidden="true">
      <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#c4b5ff" />
        <stop offset="1" stopColor="#6d4df2" />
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
  children,
}: {
  submit: string;
  busyLabel?: string;
  /** `readAll` gives every value of a name, such as the checkboxes that are ticked. */
  onSubmit: (read: (name: string) => string, readAll: (name: string) => string[]) => Promise<void>;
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
    try {
      await onSubmit(
        (name) => String(data.get(name) ?? ""),
        (name) => data.getAll(name).map(String),
      );
      form.reset();
    } catch (e) {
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
