import { useEffect, useState } from "react";
import { api, errorText, type Update } from "./api";
import { ErrorText } from "./ui";

const DOWNLOAD_PAGE = "github.com/www-kw/2fa-authenticator/releases";

/** This version, whether a newer one exists, and the button that installs it. */
export function UpdateCard(props: { update: Update | null; onChecked: (update: Update | null) => void }) {
  const { update } = props;
  const [version, setVersion] = useState("");
  const [state, setState] = useState<"" | "checking" | "latest" | "installing">("");
  const [error, setError] = useState("");

  useEffect(() => {
    api.version().then(setVersion, () => {});
  }, []);

  async function check() {
    setState("checking");
    setError("");
    try {
      const found = await api.checkUpdate(true);
      props.onChecked(found);
      setState(found ? "" : "latest");
    } catch (e) {
      setError(errorText(e));
      setState("");
    }
  }

  async function install() {
    setState("installing");
    setError("");
    try {
      await api.installUpdate();
    } catch (e) {
      setError(errorText(e));
      setState("");
    }
  }

  if (!update) {
    return (
      <section className="card update">
        <div className="update-head">
          <span>
            Version {version}
            <small role="status">
              {state === "checking" ? "Checking…" : state === "latest" ? "You have the latest version." : ""}
            </small>
          </span>
          <button onClick={() => void check()} disabled={state === "checking"}>
            Check for updates
          </button>
        </div>
        <ErrorText text={error} />
      </section>
    );
  }
  return (
    <section className="card update">
      <div className="update-head">
        <span>
          Version {update.version} is available
          <small>You have {version}</small>
        </span>
      </div>
      {update.notes && <p className="update-notes">{update.notes}</p>}
      {update.canInstall ? (
        <button className="primary" onClick={() => void install()} disabled={state === "installing"}>
          {state === "installing" ? "Updating…" : "Update and restart"}
        </button>
      ) : (
        <p className="muted">
          This copy wasn't set up with the installer, so it can't update itself. Get the new installer from{" "}
          <span className="selectable">{DOWNLOAD_PAGE}</span>
        </p>
      )}
      <ErrorText text={error} />
    </section>
  );
}
