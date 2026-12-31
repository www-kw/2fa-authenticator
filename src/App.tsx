import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { Accounts } from "./Accounts";
import { api, errorText } from "./api";
import { LockArt, useLockArt, type GatePhase } from "./LockArt";
import { reducedMotion, slide } from "./slide";
import { checkNewPassword, ErrorText, Field, SecretForm } from "./ui";

type Screen = "loading" | "create" | "locked" | "open";

export function App() {
  const [screen, setScreen] = useState<Screen>("loading");
  const [error, setError] = useState("");
  /** Set when the user pressed Lock. That is the one lock that slides. */
  const byHand = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const { exists, unlocked } = await api.status();
      const next = unlocked ? "open" : exists ? "locked" : "create";
      // A lock that comes by itself, when the app was left unused or Windows locked, is never
      // animated, because that would keep codes on screen longer.
      if (next === "open") slide("forward", () => setScreen(next));
      else if (next === "locked" && byHand.current) slide("back", () => setScreen(next));
      else setScreen(next);
    } catch (e) {
      setError(errorText(e));
    }
    byHand.current = false;
  }, []);

  /** The Rust side locks and says so, which brings `refresh`. */
  const lock = useCallback(() => {
    byHand.current = true;
    api.lock().catch(() => {
      byHand.current = false;
    });
  }, []);

  useEffect(() => {
    void refresh();
    const unlisten = listen("locked", () => void refresh());
    return () => void unlisten.then((stop) => stop());
  }, [refresh]);

  if (screen === "loading") return <ErrorText text={error} />;
  if (screen === "open") return <Accounts onLocked={refresh} onLock={lock} />;
  return <Gate create={screen === "create"} onDone={refresh} />;
}

/** How long the picture stays red after a wrong password. */
const FAILED_MS = 1100;
/** How long the padlock is given to open before the codes take its place. */
const OPENS_MS = 460;

/** The screen in front of the vault: a picture that reacts to typing, the form, and the version. */
function Gate({ create, onDone }: { create: boolean; onDone: () => Promise<void> }) {
  const [phase, setPhase] = useState<GatePhase>("idle");
  const [version, setVersion] = useState("");
  const { art, onInput, empty } = useLockArt();

  function changePhase(next: GatePhase) {
    // A form that has finished, either way, empties its fields without an event to say so.
    if (next !== "busy") empty();
    setPhase(next);
  }

  /** The password was right: the key turns and the padlock opens, and then the vault is shown. */
  async function open() {
    setPhase("open");
    await new Promise((shown) => setTimeout(shown, reducedMotion() ? 0 : OPENS_MS));
    await onDone();
  }

  useEffect(() => {
    api.version().then(setVersion, () => {});
  }, []);

  useEffect(() => {
    if (phase !== "failed") return;
    const timer = setTimeout(() => setPhase("idle"), FAILED_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  return (
    <main className="gate" onInput={onInput}>
      <LockArt art={art} phase={phase} />
      {create ? <Create onDone={open} onPhase={changePhase} /> : <Unlock onDone={open} onPhase={changePhase} />}
      <p className="muted gate-version">{version && `Version ${version}`}</p>
    </main>
  );
}

interface GateForm {
  onDone: () => Promise<void>;
  onPhase: (phase: GatePhase) => void;
}

/** "45 seconds", "1 minute", "2 minutes 5 seconds". */
function waitText(seconds: number) {
  const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return [minutes > 0 && count(minutes, "minute"), (rest > 0 || minutes === 0) && count(rest, "second")].filter(Boolean).join(" ");
}

/**
 * How long until a password may be tried, in seconds, after too many wrong ones. The Rust side
 * keeps the wait and refuses to look at a password during it. This only shows it counting down.
 */
function useUnlockWait() {
  /** When the wait ends, by this PC's clock. 0 when there is none. */
  const [until, setUntil] = useState(0);
  const [left, setLeft] = useState(0);

  const check = useCallback(async () => {
    const { waitSeconds } = await api.status();
    setUntil(waitSeconds > 0 ? Date.now() + waitSeconds * 1000 : 0);
    setLeft(waitSeconds);
  }, []);

  // A wait is not over because the app was closed and opened again.
  useEffect(() => {
    check().catch(() => {});
  }, [check]);

  useEffect(() => {
    if (!until) return;
    const timer = setInterval(() => {
      const seconds = Math.ceil((until - Date.now()) / 1000);
      if (seconds > 0) setLeft(seconds);
      // It looks over. The Rust side has the last word.
      else check().catch(() => {});
    }, 250);
    return () => clearInterval(timer);
  }, [until, check]);

  return { left, check };
}

function Unlock({ onDone, onPhase }: GateForm) {
  const { left, check } = useUnlockWait();
  const waiting = left > 0;

  // The field cannot hold the keyboard during a wait, so it is given back afterwards.
  useEffect(() => {
    if (!waiting) document.querySelector<HTMLInputElement>(".gate input")?.focus();
  }, [waiting]);

  return (
    <>
      <h1>Vault locked</h1>
      <p className="muted">Enter your master password to see your codes.</p>
      <SecretForm
        submit="Unlock"
        busyLabel="Unlocking…"
        onPhase={onPhase}
        held={waiting ? `Too many wrong passwords. Try again in ${waitText(left)}.` : undefined}
        onSubmit={async (read) => {
          try {
            await api.unlock(read("password"));
          } catch (e) {
            // That may have been one wrong password too many.
            await check().catch(() => {});
            throw e;
          }
          await onDone();
        }}
      >
        <Field label="Master password" name="password" type="password" required autoFocus disabled={waiting} />
      </SecretForm>
    </>
  );
}

function Create({ onDone, onPhase }: GateForm) {
  return (
    <>
      <h1>Create your vault</h1>
      <p className="muted">
        Your master password encrypts everything on this PC. <strong>It can't be recovered or reset</strong>, so keep a
        copy somewhere safe.
      </p>
      <SecretForm
        submit="Create vault"
        busyLabel="Creating…"
        onPhase={onPhase}
        onSubmit={async (read) => {
          checkNewPassword(read("password"), read("repeat"));
          await api.createVault(read("password"));
          await onDone();
        }}
      >
        <Field
          label="Master password"
          name="password"
          type="password"
          required
          autoFocus
          hint="At least 12 characters. Four or more random words work well."
        />
        <Field label="Repeat password" name="repeat" type="password" required />
      </SecretForm>
    </>
  );
}
