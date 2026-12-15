import { useState } from "react";
import { api, errorText, type Code, type Folder } from "./api";
import { CodeButton, Digits } from "./CodeButton";
import { nameOf, secondsLeft } from "./format";
import { Icon } from "./icons";
import { ServiceLogo } from "./ServiceLogo";
import { ErrorText, Field, IconButton, Modal, Page, Ring, SecretForm } from "./ui";

/** Always this long, so it says nothing about the real key. */
const MASK = "*".repeat(20);

const ALGORITHMS = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" };

function backupCodesText({ backupCodes, backupCodesUnused }: Code) {
  if (backupCodes === 0) return "None saved";
  return `${backupCodesUnused} of ${backupCodes} left`;
}

export function AccountPage(props: {
  account: Code;
  folders: Folder[];
  now: number;
  copied: boolean;
  revealed: boolean;
  onBack: () => void;
  onCopy: () => void;
  onReveal: () => void;
  onCopySecret: () => void;
  onBackupCodes: () => void;
  onFolder: (folderId: string | null) => void;
  onSaved: (message: string) => void;
  onDeleted: (message: string) => void;
}) {
  const { account, copied } = props;
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const name = nameOf(account);
  const close = () => setDialog(null);

  return (
    <Page
      onBack={props.onBack}
      actions={
        <>
          <IconButton icon="edit" label="Rename" onClick={() => setDialog("edit")} />
          <IconButton icon="trash" label="Delete" onClick={() => setDialog("delete")} className="danger" />
        </>
      }
    >
      <div className="identity">
        <ServiceLogo service={name} large />
        <h1>{name}</h1>
        {account.issuer && account.label && <p className="muted">{account.label}</p>}
      </div>

      <CodeButton
        className={copied ? "card big-code copied" : "card big-code"}
        aria-label="Copy code"
        aria-keyshortcuts="Shift+Enter"
        onCopy={props.onCopy}
        onReveal={props.onReveal}
      >
        <Digits account={account} revealed={props.revealed} />
        <Ring left={secondsLeft(account, props.now)} period={account.period} done={copied} />
      </CodeButton>

      <div className="tiles">
        <button className="card tile" onClick={props.onCopy}>
          <Icon name={copied ? "check" : "copy"} size={24} />
          <span>{copied ? "Copied" : "Copy code"}</span>
          <small>Clears automatically</small>
        </button>
        <button className="card tile" onClick={props.onBackupCodes}>
          <Icon name="lifebuoy" size={24} />
          <span>Backup codes</span>
          <small>{backupCodesText(account)}</small>
        </button>
      </div>

      <ul className="card facts">
        <li>
          <Icon name="key" size={22} />
          <span>
            Secret key
            <small className="mask" aria-label="Hidden">
              {MASK}
            </small>
          </span>
          <IconButton icon="copy" label="Copy secret key" onClick={props.onCopySecret} />
        </li>
        {props.folders.length > 0 && (
          <li>
            <Icon name="folder" size={22} />
            <span>Folder</span>
            <select
              aria-label="Folder"
              value={account.folderId ?? ""}
              onChange={(e) => props.onFolder(e.target.value || null)}
            >
              <option value="">None</option>
              {props.folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </li>
        )}
        <li>
          <Icon name="shield" size={22} />
          <span>
            Time-based (TOTP)
            <small>
              {account.code.length} digits · {account.period} seconds · {ALGORITHMS[account.algorithm]}
            </small>
          </span>
        </li>
        {account.addedAt !== null && (
          <li>
            <Icon name="calendar" size={22} />
            <span>
              Added
              <small>{new Date(account.addedAt * 1000).toLocaleDateString(undefined, { dateStyle: "medium" })}</small>
            </span>
          </li>
        )}
      </ul>

      {dialog === "edit" && (
        <Modal title="Rename account" onClose={close}>
          <SecretForm
            submit="Save"
            onSubmit={async (read) => {
              await api.renameAccount(account.id, read("issuer"), read("label"));
              close();
              props.onSaved("Saved.");
            }}
          >
            <Field label="Service" name="issuer" defaultValue={account.issuer} autoFocus />
            <Field label="Account" name="label" defaultValue={account.label} />
          </SecretForm>
        </Modal>
      )}
      {dialog === "delete" && <DeleteDialog account={account} onClose={close} onDeleted={props.onDeleted} />}
    </Page>
  );
}

function DeleteDialog(props: { account: Code; onClose: () => void; onDeleted: (message: string) => void }) {
  const { account } = props;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    try {
      await api.deleteAccount(account.id);
      props.onDeleted("Account deleted.");
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <Modal title={`Delete ${nameOf(account)}?`} onClose={props.onClose}>
      <p>
        {account.backupCodes > 0 ? "Its key and backup codes are" : "Its key is"} removed from this app for good, and 2FA
        stays on at the service. <strong>Turn 2FA off there first, or you could be locked out.</strong>
      </p>
      <ErrorText text={error} />
      <div className="actions">
        <button onClick={props.onClose}>Cancel</button>
        <button className="destroy" onClick={() => void remove()} disabled={busy}>
          Delete
        </button>
      </div>
    </Modal>
  );
}
