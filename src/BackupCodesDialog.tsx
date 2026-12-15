import { useCallback, useEffect, useState } from "react";
import { api, errorText, type BackupCode, type Code } from "./api";
import { ErrorText, Modal, SecretForm } from "./ui";

export function BackupCodesDialog(props: { account: Code; onClose: () => void; onChanged: () => void }) {
  const { id, issuer, label } = props.account;
  const { onChanged } = props;
  const [codes, setCodes] = useState<BackupCode[] | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  /** The code whose Delete button was pressed once and now asks again. */
  const [deleting, setDeleting] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setCodes(await api.getBackupCodes(id));
    } catch (e) {
      setError(errorText(e));
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  async function change(action: () => Promise<unknown>, message = "") {
    setError("");
    setStatus("");
    try {
      await action();
      setStatus(message);
    } catch (e) {
      setError(errorText(e));
    }
    setDeleting(null);
    await load();
    onChanged();
  }

  async function copy(code: string) {
    setError("");
    try {
      const seconds = await api.copyBackupCode(id, code);
      setStatus(`Copied. Clears in ${seconds} seconds. Mark it as used once you've signed in with it.`);
    } catch (e) {
      setError(errorText(e));
    }
  }

  const hasCodes = codes !== null && codes.length > 0;
  return (
    <Modal title={`Backup codes for ${issuer || label}`} onClose={props.onClose}>
      <p className="muted">
        For signing in when you can't use this app's codes, so <strong>also keep a copy outside this PC</strong>.
      </p>

      {hasCodes && (
        <ul className="backup-codes">
          {codes.map(({ code, used }) => (
            <li key={code} className={used ? "used" : undefined}>
              <code>{code}</code>
              <label>
                <input
                  type="checkbox"
                  aria-label={`${code} is used`}
                  checked={used}
                  onChange={() => void change(() => api.setBackupCodeUsed(id, code, !used))}
                />
                Used
              </label>
              <button type="button" className="link" aria-label={`Copy ${code}`} onClick={() => void copy(code)}>
                Copy
              </button>
              {deleting === code ? (
                <button
                  type="button"
                  className="link confirm"
                  onClick={() => void change(() => api.deleteBackupCode(id, code), "Code deleted.")}
                >
                  Confirm
                </button>
              ) : (
                <button
                  type="button"
                  className="link danger"
                  aria-label={`Delete ${code}`}
                  onClick={() => setDeleting(code)}
                >
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="status">
        {status}
      </p>
      <ErrorText text={error} />

      {codes && (
        <SecretForm
          submit="Save codes"
          onSubmit={async (read) => {
            await api.addBackupCodes(id, read("codes"), read("replace") === "on");
            setError("");
            setStatus("Codes saved. Check that they match the originals.");
            await load();
            onChanged();
          }}
        >
          <label className="field">
            <span>{hasCodes ? "Add more codes" : "Paste your codes"}</span>
            <textarea
              name="codes"
              rows={4}
              required
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
            />
            <small>One per line. Spaces and dashes inside a code are kept.</small>
          </label>
          {hasCodes && (
            <label className="check">
              <input type="checkbox" name="replace" />
              Replace all the codes above
            </label>
          )}
        </SecretForm>
      )}
    </Modal>
  );
}
