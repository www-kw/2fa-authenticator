import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import { Accounts } from "./Accounts";
import { api, errorText } from "./api";
import { LockArt, useLockArt, type GatePhase } from "./LockArt";
import { reducedMotion, slide } from "./slide";
import { checkNewPassword, ErrorText, Field, SecretForm } from "./ui";

type Screen = "loading" | "create" | "locked" | "open";

export function App() {
  const [screen, setScreen] = useState<Screen>("loading");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const { exists, unlocked } = await api.status();
      const next = unlocked ? "open" : exists ? "locked" : "create";
      // Locking is never animated, because that would keep codes on screen longer.
      if (next === "open") slide("forward", () => setScreen(next));
      else setScreen(next);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unlisten = listen("locked", () => void refresh());
    return () => void unlisten.then((stop) => stop());
  }, [refresh]);

  if (screen === "loading") return <ErrorText text={error} />;
  if (screen === "open") return <Accounts onLocked={refresh} />;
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

function Unlock({ onDone, onPhase }: GateForm) {
  return (
    <>
      <h1>Vault locked</h1>
      <p className="muted">Enter your master password to see your codes.</p>
      <SecretForm
        submit="Unlock"
        busyLabel="Unlocking…"
        onPhase={onPhase}
        onSubmit={async (read) => {
          await api.unlock(read("password"));
          await onDone();
        }}
      >
        <Field label="Master password" name="password" type="password" required autoFocus />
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
