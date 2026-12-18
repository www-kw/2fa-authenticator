import { useEffect, useState } from "react";
import { api, errorText, type Settings, type Update } from "./api";
import { Icon } from "./icons";
import { ErrorText, Page } from "./ui";
import { UpdateCard } from "./UpdateCard";

const AUTO_LOCK = [1, 2, 5, 10, 15, 30, 60];
const CLIPBOARD = [10, 20, 30, 60, 120];

export function SettingsPage(props: {
  update: Update | null;
  onUpdateChecked: (update: Update | null) => void;
  onBack: () => void;
  onBackup: () => void;
  onPassword: () => void;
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
    <Page title="Settings" onBack={props.onBack}>
      <section className="card prefs">
        {settings && (
          <>
            <label>
              <Icon name="lock" size={22} />
              <span>
                Lock when unused for
                <small>Also when Windows locks or sleeps</small>
              </span>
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
            <label>
              <Icon name="clock" size={22} />
              <span>Clear copied codes and keys after</span>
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
            <label>
              <Icon name="refresh" size={22} />
              <span>
                Check for updates
                <small>Asks GitHub when you unlock. Nothing is installed without asking you.</small>
              </span>
              <input
                type="checkbox"
                className="switch"
                checked={settings.checkUpdates}
                onChange={(e) => void save({ ...settings, checkUpdates: e.target.checked })}
              />
            </label>
          </>
        )}
        <ErrorText text={error} />
      </section>

      <div className="stack">
        <button className="card option" onClick={props.onBackup}>
          <Icon name="download" size={22} />
          <span>
            Backup and restore
            <small>An encrypted copy of everything here</small>
          </span>
          <Icon name="chevron" size={18} />
        </button>
        <button className="card option" onClick={props.onPassword}>
          <Icon name="key" size={22} />
          <span>Change master password</span>
          <Icon name="chevron" size={18} />
        </button>
      </div>

      <UpdateCard update={props.update} onChecked={props.onUpdateChecked} />

      <p className="muted footnote">Codes rejected? Check that Windows is set to update its time automatically.</p>
    </Page>
  );
}
