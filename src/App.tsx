import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import { Accounts } from "./Accounts";
import { api, errorText } from "./api";
import { checkNewPassword, ErrorText, Field, SecretForm } from "./ui";

type Screen = "loading" | "create" | "locked" | "open";

export function App() {
  const [screen, setScreen] = useState<Screen>("loading");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const { exists, unlocked } = await api.status();
      setScreen(unlocked ? "open" : exists ? "locked" : "create");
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
  return (
    <main className="gate">
      <Shield />
      {screen === "create" ? <Create onDone={refresh} /> : <Unlock onDone={refresh} />}
    </main>
  );
}

function Unlock({ onDone }: { onDone: () => Promise<void> }) {
  return (
    <>
      <h1>Vault locked</h1>
      <SecretForm
        submit="Unlock"
        busyLabel="Unlocking…"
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

function Create({ onDone }: { onDone: () => Promise<void> }) {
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
          hint="At least 12 characters. Four or more random words works well."
        />
        <Field label="Repeat password" name="repeat" type="password" required />
      </SecretForm>
    </>
  );
}

function Shield() {
  return (
    <svg className="shield" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2 20 5v6.5c0 5-3.3 8.600-8 10.500-4.700-1.900-8-5.500-8-10.500V5Z" />
    </svg>
  );
}
