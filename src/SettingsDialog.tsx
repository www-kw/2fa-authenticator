import { useEffect, useState } from "react";
import { api, errorText, type ImportPreview, type Settings } from "./api";
import { checkNewPassword, ErrorText, Field, Modal, SecretForm } from "./ui";

const AUTO_LOCK = [1, 2, 5, 10, 15, 30, 60];
const CLIPBOARD = [10, 20, 30, 60, 120];

export function SettingsDialog(props: {
  onClose: () => void;
  onDone: (message: string) => void;
  onReview: (preview: ImportPreview) => void;
}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.getSettings().then(setSettings, (e) => setError(errorText(e)));
  }, []);

  async function save(next: Settings) {
    const previous = settings;
    setSettings(next);
    setError("");
    try {
      await api.setSettings(next);
    } catch (e) {
      setSettings(previous);
      setError(errorText(e));
    }
  }

  return (
    <Modal title="Settings" onClose={props.onClose}>
      <section>
        {settings && (
          <div className="row">
            <label className="field">
              <span>Lock when unused for</span>
              <select
                value={settings.autoLockMinutes}
                onChange={(e) => void save({ ...settings, autoLockMinutes: Number(e.target.value) })}
              >
                {AUTO_LOCK.map((n) => (
                  <option key={n} value={n}>
                    {n} min
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Clear copied codes after</span>
              <select
                value={settings.clipboardSeconds}
                onChange={(e) => void save({ ...settings, clipboardSeconds: Number(e.target.value) })}
              >
                {CLIPBOARD.map((n) => (
                  <option key={n} value={n}>
                    {n} sec
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <p className="muted">It also locks when Windows locks or sleeps.</p>
        <ErrorText text={error} />
      </section>

      <details>
        <summary>Save a backup</summary>
        <p className="muted">
          Saves an encrypted copy of all accounts and their backup codes. Keep the file and its password somewhere other than this PC.
        </p>
        <SecretForm
          submit="Save backup…"
          onSubmit={async (read) => {
            checkNewPassword(read("password"), read("repeat"));
            if (await api.exportBackup(read("password"))) props.onDone("Backup saved.");
          }}
        >
          <Field label="Backup password" name="password" type="password" required hint="At least 12 characters." />
          <Field label="Repeat password" name="repeat" type="password" required />
        </SecretForm>
      </details>

      <details>
        <summary>Restore a backup</summary>
        <p className="muted">Adds accounts from a backup. Nothing you already have is removed.</p>
        <SecretForm
          submit="Choose backup…"
          onSubmit={async (read) => {
            const preview = await api.importBackup(read("password"));
            if (preview) props.onReview(preview);
          }}
        >
          <Field label="Backup password" name="password" type="password" required />
        </SecretForm>
      </details>

      <details>
        <summary>Change master password</summary>
        <p className="muted">Older backups keep the password they were saved with.</p>
        <SecretForm
          submit="Change password"
          onSubmit={async (read) => {
            checkNewPassword(read("next"), read("repeat"));
            await api.changePassword(read("current"), read("next"));
            props.onDone("Master password changed.");
          }}
        >
          <Field label="Current password" name="current" type="password" required />
          <Field label="New password" name="next" type="password" required hint="At least 12 characters." />
          <Field label="Repeat new password" name="repeat" type="password" required />
        </SecretForm>
      </details>

      <p className="muted">Codes rejected? Check that Windows is set to update its time automatically.</p>
    </Modal>
  );
}
