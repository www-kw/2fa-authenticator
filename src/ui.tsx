import { useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { errorText } from "./api";

export const MIN_PASSWORD = 12;

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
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
        <button type="button" className="icon" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </header>
      {children}
    </dialog>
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
  onSubmit: (read: (name: string) => string) => Promise<void>;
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
      await onSubmit((name) => String(data.get(name) ?? ""));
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
