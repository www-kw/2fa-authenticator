import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type PointerEvent,
  type ReactNode,
} from "react";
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
    document.body.scrollTo(0, 0);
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

const SHEET_LEAVES_MS = 240;

/** How many sheets, and copies of sheets on their way out, are on the page. */
let sheets = 0;

/**
 * Stops the page behind a sheet from scrolling, until the function it returns
 * is called. The page's scroll bar goes, so that a sheet reaches both edges of
 * the window, and padding of the bar's width keeps the page from moving.
 */
function holdPage() {
  const root = document.documentElement;
  if (sheets++ === 0) {
    // The page scrolls inside the body, under the window's frame.
    root.style.setProperty("--scroll-bar", `${document.body.offsetWidth - document.body.clientWidth}px`);
    root.dataset.sheet = "";
  }
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--sheets > 0) return;
    delete root.dataset.sheet;
    root.style.removeProperty("--scroll-bar");
  };
}

/**
 * Makes a copy of a sheet that is about to be removed, and returns what slides
 * the copy away. Sheets close by being taken off the page, wherever that is
 * decided, so there is nothing left to animate: a lifeless copy stands in for a
 * moment. It holds no typed text, because copying an element does not copy what
 * was typed.
 */
function copyToSlideOut(dialog: HTMLDialogElement): () => Promise<void> {
  if (!dialog.open || reducedMotion()) return async () => {};
  const box = dialog.getBoundingClientRect();
  const ghost = dialog.cloneNode(true) as HTMLDialogElement;
  ghost.classList.add("modal-ghost");
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  ghost.removeAttribute("aria-labelledby");
  ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  // The place it was measured at includes how far it had been pulled down.
  Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, translate: "none" });
  // Lists inside keep the place they were scrolled to.
  const scrolled = [...dialog.querySelectorAll("*")].map((el) => el.scrollTop);
  return () => {
    const shade = document.createElement("div");
    shade.className = "modal-shade";
    document.body.append(shade, ghost);
    ghost.querySelectorAll("*").forEach((el, i) => (el.scrollTop = scrolled[i] ?? 0));
    const timing = { duration: SHEET_LEAVES_MS, easing: "cubic-bezier(0.5, 0, 0.85, 0.45)", fill: "forwards" as const };
    shade.animate([{ opacity: 1 }, { opacity: 0 }], timing);
    const gone = () => {
      ghost.remove();
      shade.remove();
    };
    return ghost.animate([{ translate: "0 0" }, { translate: `0 ${window.innerHeight - box.top}px` }], timing).finished.then(gone, gone);
  };
}

/** How far down a sheet must be pulled to be sent away, and how fast a short flick must be. */
const PULL_CLOSES_PX = 110;
const FLICK_PX_PER_MS = 0.7;

/**
 * A sheet that slides up from the bottom edge of the window. It is on the page
 * for as long as its owner shows it. Its close button, Escape, a press outside
 * it and pulling it down by its top all ask the owner to take it away.
 */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const shown = useRef(false);
  const pressedOutside = useRef(false);

  useLayoutEffect(() => {
    const dialog = ref.current;
    const release = holdPage();
    shown.current = true;
    // Runs while the sheet is still on the page, just before it is taken off.
    return () => {
      shown.current = false;
      const slideOut = dialog ? copyToSlideOut(dialog) : async () => {};
      // Closed while it is still on the page, the keyboard goes back to where it was before the sheet.
      dialog?.close();
      // While developing, React takes every new part off the page once and puts it straight back.
      // Then there is nothing to slide away.
      queueMicrotask(() => void (shown.current ? Promise.resolve() : slideOut()).then(release));
    };
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // Opening focuses the close button, and autoFocus has no effect before that.
    dialog?.querySelector<HTMLInputElement>("form input, input[type=search]")?.focus();
    return () => dialog?.close();
  }, []);

  /** Lets the top of the sheet be pulled down. Far or fast enough sends the sheet away. */
  function pull(event: PointerEvent<HTMLElement>) {
    const dialog = ref.current;
    if (!dialog || event.button !== 0 || (event.target as Element).closest("button")) return;
    const handle = event.currentTarget;
    const from = event.clientY;
    let last = { y: from, time: event.timeStamp, speed: 0 };
    handle.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => {
      const time = Math.max(1, e.timeStamp - last.time);
      last = { y: e.clientY, time: e.timeStamp, speed: (e.clientY - last.y) / time };
      dialog.style.translate = `0 ${Math.max(0, e.clientY - from)}px`;
    };
    const end = (e: globalThis.PointerEvent) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      const pulled = Math.max(0, e.clientY - from);
      const away = e.type === "pointerup" && (pulled > PULL_CLOSES_PX || (pulled > 24 && last.speed > FLICK_PX_PER_MS));
      if (away) return onClose();
      dialog.style.translate = "";
      if (pulled > 0 && !reducedMotion()) {
        dialog.animate([{ translate: `0 ${pulled}px` }, { translate: "0 0" }], { duration: 200, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" });
      }
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  /** The dimmed page around a sheet belongs to the sheet, so a press there arrives here. */
  const isOutside = (event: { target: EventTarget; clientY: number }) =>
    !!ref.current && event.target === ref.current && event.clientY < ref.current.getBoundingClientRect().top;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // Both ends of the press, so that selecting text and letting go outside closes nothing.
      onPointerDown={(e) => (pressedOutside.current = isOutside(e))}
      onClick={(e) => pressedOutside.current && isOutside(e) && onClose()}
    >
      <header className="modal-head" onPointerDown={pull}>
        <span className="sheet-grip" aria-hidden="true" />
        <h2 id={titleId}>{title}</h2>
        <IconButton icon="close" label="Close" onClick={onClose} />
      </header>
      <div className="sheet-body">{children}</div>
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
