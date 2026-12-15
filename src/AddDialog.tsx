import { useState } from "react";
import { api, errorText, type ImportPreview } from "./api";
import { ErrorText, Field, Modal, SecretForm } from "./ui";

export function AddDialog(props: {
  onClose: () => void;
  onAdded: (message: string) => void;
  onReview: (preview: ImportPreview) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function scan(from: () => Promise<ImportPreview | null>) {
    setBusy(true);
    setError("");
    try {
      const preview = await from();
      if (preview) return props.onReview(preview);
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  }

  return (
    <Modal title="Add account" onClose={props.onClose}>
      <section>
        <h3>QR code</h3>
        <p className="muted">Show the whole QR code on your screen. Google Authenticator exports work too.</p>
        <div className="actions start">
          <button className="primary" disabled={busy} onClick={() => void scan(api.scanScreen)}>
            {busy ? "Looking…" : "Scan my screen"}
          </button>
          <button disabled={busy} onClick={() => void scan(api.scanImage)}>
            Choose an image
          </button>
        </div>
        <ErrorText text={error} />
      </section>
      <section>
        <h3>Setup key</h3>
        <SecretForm
          submit="Add account"
          onSubmit={async (read) => {
            const preview = await api.addAccount({
              issuer: read("issuer"),
              label: read("label"),
              secret: read("secret"),
              algorithm: read("algorithm"),
              digits: Number(read("digits")),
              period: Number(read("period")),
            });
            if (preview) props.onReview(preview);
            else props.onAdded("Account added.");
          }}
        >
          <Field label="Service" name="issuer" placeholder="GitHub" />
          <Field label="Account" name="label" placeholder="you@example.com" />
          <Field label="Key or otpauth:// link" name="secret" type="password" required />
          <details>
            <summary>Advanced</summary>
            <p className="muted">Change these only if the site tells you to.</p>
            <div className="row">
              <label className="field">
                <span>Algorithm</span>
                <select name="algorithm" defaultValue="SHA1">
                  <option value="SHA1">SHA-1</option>
                  <option value="SHA256">SHA-256</option>
                  <option value="SHA512">SHA-512</option>
                </select>
              </label>
              <label className="field">
                <span>Digits</span>
                <select name="digits" defaultValue="6">
                  <option>6</option>
                  <option>7</option>
                  <option>8</option>
                </select>
              </label>
              <Field label="Seconds" name="period" type="number" min={5} max={300} defaultValue={30} required />
            </div>
          </details>
        </SecretForm>
      </section>
    </Modal>
  );
}

const accountCount = (n: number) => (n === 1 ? "1 account" : `${n} accounts`);
const codeCount = (n: number) => (n === 1 ? "1 backup code" : `${n} backup codes`);

export function ReviewImport(props: { preview: ImportPreview; onClose: () => void; onDone: (message: string) => void }) {
  const { accounts, notes } = props.preview;
  const [selected, setSelected] = useState(() => accounts.filter((a) => !a.duplicate).map((a) => a.index));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function cancel() {
    void api.cancelImport();
    props.onClose();
  }

  async function confirm() {
    setBusy(true);
    try {
      const { added, updated } = await api.confirmImport(selected);
      const parts = [];
      if (added || !updated) parts.push(`${accountCount(added)} added.`);
      if (updated) parts.push(`Backup codes added to ${accountCount(updated)}.`);
      props.onDone(parts.join(" "));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  const toggle = (index: number) =>
    setSelected((now) => (now.includes(index) ? now.filter((i) => i !== index) : [...now, index]));

  return (
    <Modal title={accounts.length === 1 ? "Add this account?" : `Found ${accounts.length} accounts`} onClose={cancel}>
      <ul className="review">
        {accounts.map((a) => (
          <li key={a.index}>
            <label>
              <input
                type="checkbox"
                disabled={a.duplicate && a.newBackupCodes === 0}
                checked={selected.includes(a.index)}
                onChange={() => toggle(a.index)}
              />
              <span>
                <strong>{a.issuer || a.label}</strong>
                {a.issuer && a.label && <small>{a.label}</small>}
                {a.duplicate && <small>Already in your vault</small>}
                {a.newBackupCodes > 0 && (
                  <small>
                    {a.duplicate ? "Tick to add" : "Includes"} {codeCount(a.newBackupCodes)}
                  </small>
                )}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {notes.map((note) => (
        <p key={note} className="note">
          {note}
        </p>
      ))}
      <ErrorText text={error} />
      <div className="actions">
        <button onClick={cancel}>Cancel</button>
        <button className="primary" disabled={busy || selected.length === 0} onClick={() => void confirm()}>
          Add {selected.length || ""}
        </button>
      </div>
    </Modal>
  );
}
