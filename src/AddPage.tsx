import { useState } from "react";
import { api, errorText, type ImportPreview } from "./api";
import { Icon } from "./icons";
import { ServiceLogo } from "./ServiceLogo";
import { ErrorText, Field, Modal, Page, SecretForm } from "./ui";

export function AddPage(props: {
  onBack: () => void;
  onEnterKey: () => void;
  onReview: (preview: ImportPreview) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function scan(from: () => Promise<ImportPreview | null>) {
    setBusy(true);
    setError("");
    try {
      const preview = await from();
      if (preview) props.onReview(preview);
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  }

  return (
    <Page title="Add account" onBack={props.onBack}>
      <div className="scan-intro">
        <ScanArt />
        <h2>Scan a setup QR code</h2>
        <p className="muted">
          Show the whole QR code anywhere on your screen. Google Authenticator exports work too.
        </p>
      </div>
      <button className="primary big" disabled={busy} onClick={() => void scan(api.scanScreen)}>
        <Icon name="scan" />
        {busy ? "Looking…" : "Scan my screen"}
      </button>
      <ErrorText text={error} />
      <p className="or">or</p>
      <div className="stack">
        <button className="card option" disabled={busy} onClick={() => void scan(api.scanArea)}>
          <Icon name="area" size={22} />
          <span>Select an area of the screen</span>
          <Icon name="chevron" size={18} />
        </button>
        <button className="card option" disabled={busy} onClick={() => void scan(api.scanImage)}>
          <Icon name="image" size={22} />
          <span>Choose an image</span>
          <Icon name="chevron" size={18} />
        </button>
        <button className="card option" onClick={props.onEnterKey}>
          <Icon name="keyboard" size={22} />
          <span>Enter setup key</span>
          <Icon name="chevron" size={18} />
        </button>
      </div>
    </Page>
  );
}

/** Decorative only: this is not a readable QR code. */
function ScanArt() {
  const dots = "110100101 011010110 101101001 010110101 110011010 001101101 101010011 010101100 100110101".split(" ");
  return (
    <span className="scan-art" aria-hidden="true">
      <svg viewBox="0 0 100 100" fill="none">
        <path className="corners" d="M14 30V20a6 6 0 0 1 6-6h10M70 14h10a6 6 0 0 1 6 6v10M86 70v10a6 6 0 0 1-6 6H70M30 86H20a6 6 0 0 1-6-6V70" />
        <g className="dots">
          {dots.flatMap((line, y) =>
            [...line].map((dot, x) => {
              const underFinder = (x < 4 && y < 4) || (x > 4 && y < 4) || (x < 4 && y > 4);
              return dot === "1" && !underFinder && (
                <rect key={`${x}-${y}`} x={28 + x * 5} y={28 + y * 5} width="4.400" height="4.400" rx="0.800" />
              );
            }),
          )}
        </g>
        <g className="finders">
          <path d="M29.500 29.500h13v13h-13ZM57.500 29.500h13v13h-13ZM29.500 57.500h13v13h-13Z" />
          <path className="solid" d="M34 34h4v4h-4ZM62 34h4v4h-4ZM34 62h4v4h-4Z" />
        </g>
      </svg>
      <span className="scan-line" />
    </span>
  );
}

export function SetupKeyPage(props: {
  onBack: () => void;
  onAdded: (message: string) => void;
  onReview: (preview: ImportPreview) => void;
}) {
  return (
    <Page title="Enter setup key" onBack={props.onBack}>
      <p className="muted">Sites usually show this next to the QR code, under a link like “Can't scan it?”.</p>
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
        <Field label="Service" name="issuer" placeholder="GitHub" autoFocus />
        <Field label="Account" name="label" placeholder="you@example.com" />
        <Field label="Key or otpauth:// link" name="secret" type="password" required />
        <details className="fold">
          <summary>
            <Icon name="chevron" size={16} />
            Advanced
          </summary>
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
    </Page>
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
              <ServiceLogo service={a.issuer || a.label} />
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
          {selected.length > 1 ? `Add ${selected.length}` : "Add"}
        </button>
      </div>
    </Modal>
  );
}
