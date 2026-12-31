import { useEffect, useState } from "react";
import { api, errorText, type Listing, type Settings, type Update } from "./api";
import { Icon } from "./icons";
import { fadeToTheme, type Theme } from "./theme";
import { ErrorText, Page } from "./ui";
import { UpdateCard } from "./UpdateCard";

const AUTO_LOCK = [1, 2, 5, 10, 15, 30, 60];
const CLIPBOARD = [10, 20, 30, 60, 120];
/** Wrong passwords in a row before the lock screen makes you wait. 0 is never. */
const WRONG_PASSWORDS = [0, 3, 5, 10];
const THEMES: { theme: Theme; name: string }[] = [
  { theme: "system", name: "As Windows" },
  { theme: "light", name: "Light" },
  { theme: "dark", name: "Dark" },
];

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** What is in the vault, at a glance. */
function Overview({ listing }: { listing: Listing }) {
  const { accounts, folders } = listing;
  const codesLeft = accounts.reduce((sum, a) => sum + a.backupCodesUnused, 0);
  const without = accounts.filter((a) => a.backupCodes === 0).length;
  const stats = [
    { value: accounts.length, label: accounts.length === 1 ? "Account" : "Accounts" },
    { value: folders.length, label: folders.length === 1 ? "Folder" : "Folders" },
    { value: codesLeft, label: codesLeft === 1 ? "Backup code" : "Backup codes" },
  ];
  return (
    <section className="card overview" aria-label="Overview">
      <dl>
        {stats.map((stat) => (
          <div key={stat.label}>
            <dd>{stat.value}</dd>
            <dt>{stat.label}</dt>
          </div>
        ))}
      </dl>
      {accounts.length > 0 && (
        <p className="muted">
          {without === 0
            ? "Every account has backup codes saved."
            : `${count(without, "account has", "accounts have")} no backup codes saved.`}
        </p>
      )}
    </section>
  );
}

export function SettingsPage(props: {
  listing: Listing | null;
  update: Update | null;
  onUpdateChecked: (update: Update | null) => void;
  onBack: () => void;
  onBackup: () => void;
  onPassword: () => void;
}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  /** As saved, so a check never starts before the switch that allows it is stored. */
  const [checksOn, setChecksOn] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  /** Kept outside the vault, so the lock screen has it too. */
  const [theme, setTheme] = useState<Theme | null>(null);
  /** Kept outside the vault too, as the lock screen is what it is about. */
  const [wrongLimit, setWrongLimit] = useState<number | null>(null);

  useEffect(() => {
    api.getTheme().then(setTheme, () => {});
    api.getWrongPasswordLimit().then(setWrongLimit, () => {});
  }, []);

  async function changeWrongLimit(next: number) {
    const previous = wrongLimit;
    setWrongLimit(next);
    setError("");
    try {
      await api.setWrongPasswordLimit(next);
    } catch (e) {
      setWrongLimit(previous);
      setError(errorText(e));
    }
  }

  async function changeTheme(next: Theme) {
    const previous = theme;
    setTheme(next);
    setError("");
    try {
      // The window changes first, as "As Windows" has no colors of its own to show.
      await api.setTheme(next);
      fadeToTheme(next);
    } catch (e) {
      setTheme(previous);
      setError(errorText(e));
    }
  }

  useEffect(() => {
    const loaded = (found: Settings) => {
      setSettings(found);
      setChecksOn(found.checkUpdates);
    };
    api.getSettings().then(loaded, (e) => setError(errorText(e)));
  }, []);

  async function save(next: Settings) {
    const previous = settings;
    setSettings(next);
    setError("");
    try {
      await api.setSettings(next);
      setChecksOn(next.checkUpdates);
    } catch (e) {
      setSettings(previous);
      setError(errorText(e));
    }
  }

  return (
    <Page title="Settings" onBack={props.onBack}>
      {props.listing && <Overview listing={props.listing} />}

      {/* Near the top, so the check that starts when this page opens can be seen. */}
      <UpdateCard update={props.update} enabled={checksOn} onChecked={props.onUpdateChecked} />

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
            {wrongLimit !== null && (
              <label>
                <Icon name="shield" size={22} />
                <span>
                  Wrong password delay
                  <small>A wait before the next try: 30 seconds, then doubling, up to 15 minutes</small>
                </span>
                <select
                  aria-label="Wrong password delay"
                  value={wrongLimit}
                  onChange={(e) => void changeWrongLimit(Number(e.target.value))}
                >
                  {WRONG_PASSWORDS.map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? "Off" : `After ${n}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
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
            {theme && (
              <label>
                <Icon name="theme" size={22} />
                <span>Theme</span>
                <select aria-label="Theme" value={theme} onChange={(e) => void changeTheme(e.target.value as Theme)}>
                  {THEMES.map((t) => (
                    <option key={t.theme} value={t.theme}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              <Icon name="refresh" size={22} />
              <span>
                Check for updates
                <small>Asks GitHub when you unlock or open Settings. Nothing is installed without asking you.</small>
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

      <p className="muted footnote">Codes rejected? Check that Windows is set to update its time automatically.</p>
      <p className="made-with">Made with ❤️</p>
    </Page>
  );
}
