import { useState, type ReactNode } from "react";
import { api, errorText, type Logo, type LogoTarget } from "./api";
import { Icon } from "./icons";
import { LOGO_CHOICES, ServiceLogo } from "./ServiceLogo";
import { ErrorText, Modal } from "./ui";

/**
 * Lets the user choose a logo. With a `target`, an account or folder that is
 * saved, it saves the choice itself and reports with `onDone`. Without one it
 * saves nothing and hands the choice to `onPick`, null being the automatic logo.
 */
export function LogoPicker(
  props: {
    title: string;
    current: Logo | null;
    /** What is shown when nothing is chosen. */
    automatic: ReactNode;
    onClose: () => void;
  } & ({ target: LogoTarget; onDone: (message: string) => void } | { target?: undefined; onPick: (logo: Logo | null) => void }),
) {
  const { current } = props;
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** `name` is one of this interface's own logos, null the automatic one, and "file" a picture to be chosen. */
  async function choose(name: string | null | "file", message: string) {
    setBusy(true);
    setError("");
    try {
      if (props.target) {
        // False means the file dialog was closed without choosing.
        const saved = name === "file" ? await api.chooseLogoImage(props.target) : await api.setLogo(props.target, name);
        if (saved !== false) return props.onDone(message);
      } else if (name === "file") {
        const picture = await api.pickLogoImage();
        if (picture) return props.onPick(picture);
      } else {
        return props.onPick(name === null ? null : { kind: "builtin", value: name });
      }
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
          onClick={() => void choose(null, "Logo set to automatic.")}
        >
          {props.automatic}
          Automatic
        </button>
        <button
          disabled={busy}
          aria-pressed={current?.kind === "image"}
          onClick={() => void choose("file", "Logo changed.")}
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
            data-tip={choice.title}
            aria-pressed={current?.kind === "builtin" && current.value === choice.name}
            onClick={() => void choose(choice.name, "Logo changed.")}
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
