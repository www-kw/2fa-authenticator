import { useState, type ReactNode } from "react";
import { api, errorText, type Logo, type LogoTarget } from "./api";
import { Icon } from "./icons";
import { LOGO_CHOICES, ServiceLogo } from "./ServiceLogo";
import { ErrorText, Modal } from "./ui";

/** Lets the user replace the logo of an account or folder. Saves the choice itself. */
export function LogoPicker(props: {
  title: string;
  target: LogoTarget;
  current: Logo | null;
  /** What is shown when nothing is chosen. */
  automatic: ReactNode;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { target, current } = props;
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(change: () => Promise<boolean | void>, message: string) {
    setBusy(true);
    setError("");
    try {
      // False means the file dialog was closed without choosing.
      if ((await change()) !== false) return props.onDone(message);
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  }

  const wanted = query.trim().toLowerCase();
  const found = LOGO_CHOICES.filter((choice) => choice.title.toLowerCase().includes(wanted));

  return (
    <Modal title={props.title} onClose={props.onClose}>
      <div className="logo-ways">
        <button
          disabled={busy}
          aria-pressed={current === null}
          onClick={() => void save(() => api.setLogo(target, null), "Logo set to automatic.")}
        >
          {props.automatic}
          Automatic
        </button>
        <button
          disabled={busy}
          aria-pressed={current?.kind === "image"}
          onClick={() => void save(() => api.chooseLogoImage(target), "Logo changed.")}
        >
          <span className="logo small glyph" aria-hidden="true">
            <Icon name="image" />
          </span>
          From a file…
        </button>
      </div>

      <div className="search in-dialog">
        <Icon name="search" size={18} />
        <input
          type="search"
          aria-label="Search logos"
          placeholder="Search logos"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="logo-grid">
        {found.map((choice) => (
          <button
            key={choice.name}
            className="logo-choice"
            disabled={busy}
            aria-label={choice.title}
            title={choice.title}
            aria-pressed={current?.kind === "builtin" && current.value === choice.name}
            onClick={() => void save(() => api.setLogo(target, choice.name), "Logo changed.")}
          >
            <ServiceLogo service="" logo={{ kind: "builtin", value: choice.name }} />
          </button>
        ))}
        {found.length === 0 && <p className="muted">No logo matches. You can use your own picture instead.</p>}
      </div>
      <ErrorText text={error} />
    </Modal>
  );
}
