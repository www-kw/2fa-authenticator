import { useEffect, useState } from "react";
import { api, errorText, type Update } from "./api";
import { Icon } from "./icons";
import { ErrorText, Modal } from "./ui";

const DOWNLOAD_PAGE = "github.com/www-kw/2fa-authenticator/releases";

function useVersion() {
  const [version, setVersion] = useState("");
  useEffect(() => {
    api.version().then(setVersion, () => {});
  }, []);
  return version;
}

/** What a newer version brings, and the button that installs it. */
function Offer({ update }: { update: Update }) {
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState("");

  async function install() {
    setInstalling(true);
    setError("");
    try {
      await api.installUpdate();
    } catch (e) {
      setError(errorText(e));
      setInstalling(false);
    }
  }

  return (
    <>
      {update.notes && <p className="update-notes">{update.notes}</p>}
      {update.canInstall ? (
        <button className="primary" onClick={() => void install()} disabled={installing}>
          {installing ? "Updating…" : "Update and restart"}
        </button>
      ) : (
        <p className="muted">
          This copy wasn't set up with the installer, so it can't update itself. Get the new installer from{" "}
          <span className="selectable">{DOWNLOAD_PAGE}</span>
        </p>
      )}
      <ErrorText text={error} />
    </>
  );
}

/** Opened by the update button on the home page. Nothing is installed before the button in here is pressed. */
export function UpdateDialog({ update, onClose }: { update: Update; onClose: () => void }) {
  const version = useVersion();
  return (
    <Modal title={`Version ${update.version} is available`} onClose={onClose}>
      <p className="muted">{version && `You have ${version}. `}Updating closes the app and opens it again.</p>
      <Offer update={update} />
    </Modal>
  );
}

/**
 * This version, and whether a newer one exists. It asks every time Settings
 * opens, and again when checks are turned on. `enabled` is null until the
 * settings have loaded.
 */
export function UpdateCard(props: {
  update: Update | null;
  enabled: boolean | null;
  onChecked: (update: Update | null) => void;
}) {
  const { update, enabled, onChecked } = props;
  const version = useVersion();
  const [state, setState] = useState<"" | "checking" | "latest">("");
  const [error, setError] = useState("");

  useEffect(() => {
    setState(enabled ? "checking" : "");
    setError("");
    if (!enabled) return;
    let wanted = true;
    api.checkUpdate(true).then(
      (found) => {
        if (!wanted) return;
        onChecked(found);
        setState(found ? "" : "latest");
      },
      (e) => {
        if (!wanted) return;
        setError(errorText(e));
        setState("");
      },
    );
    return () => {
      wanted = false;
    };
  }, [enabled, onChecked]);

  if (update) {
    return (
      <section className="card update">
        <div className="update-head">
          <span className="update-text">
            Version {update.version} is available
            <small>You have {version}</small>
          </span>
        </div>
        <Offer update={update} />
      </section>
    );
  }
  const status =
    enabled === false
      ? "Update checks are turned off."
      : state === "checking"
        ? "Checking for updates…"
        : state === "latest"
          ? "You have the latest version."
          : "";
  return (
    <section className="card update">
      <div className="update-head">
        <span className="update-text">
          Version {version}
          <small role="status">{status}</small>
        </span>
        {state === "checking" && <span className="spinner" aria-hidden="true" />}
        {state === "latest" && (
          <span className="update-ok" aria-hidden="true">
            <Icon name="check" size={18} />
          </span>
        )}
      </div>
      <ErrorText text={error} />
    </section>
  );
}
