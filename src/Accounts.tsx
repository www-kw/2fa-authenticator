import { useCallback, useEffect, useRef, useState } from "react";
import { AddDialog, ReviewImport } from "./AddDialog";
import { api, errorText, type Code, type ImportPreview } from "./api";
import { BackupCodesDialog } from "./BackupCodesDialog";
import { SettingsDialog } from "./SettingsDialog";
import { Field, Modal, SecretForm } from "./ui";

type Open =
  | { kind: "add" | "settings" }
  | { kind: "review"; preview: ImportPreview }
  | { kind: "edit" | "delete" | "backupCodes"; account: Code };

const TOUCH_EVERY_MS = 10_000;

export function Accounts({ onLocked }: { onLocked: () => Promise<void> }) {
  const [codes, setCodes] = useState<Code[] | null>(null);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Open | null>(null);
  const [toast, setToast] = useState("");

  const reload = useCallback(async () => {
    try {
      setCodes(await api.listCodes());
    } catch {
      // The only way listing fails is that the vault is locked.
      await onLocked();
    }
  }, [onLocked]);

  useEffect(() => void reload(), [reload]);

  // Fetch new codes as soon as any shown code expires.
  const nextExpiry = codes?.length ? Math.min(...codes.map((c) => c.expiresAt)) : null;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 250);
    return () => clearInterval(timer);
  }, []);
  const expired = nextExpiry !== null && now >= nextExpiry;
  useEffect(() => {
    if (expired) void reload();
  }, [expired, nextExpiry, reload]);

  // Tell the Rust side the app is in use, which delays auto-lock.
  const lastTouch = useRef(0);
  useEffect(() => {
    const touch = () => {
      if (Date.now() - lastTouch.current < TOUCH_EVERY_MS) return;
      lastTouch.current = Date.now();
      api.touch().catch(() => void onLocked());
    };
    const events = ["pointermove", "pointerdown", "keydown", "wheel"] as const;
    events.forEach((name) => window.addEventListener(name, touch));
    return () => events.forEach((name) => window.removeEventListener(name, touch));
  }, [onLocked]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const close = () => setOpen(null);
  const done = (message: string) => {
    close();
    setToast(message);
    void reload();
  };

  async function copy(account: Code) {
    try {
      const seconds = await api.copyCode(account.id);
      setToast(`Code copied. Clears in ${seconds} seconds.`);
    } catch (e) {
      setToast(errorText(e));
    }
  }

  const query = search.trim().toLowerCase();
  const shown = codes?.filter((c) => `${c.issuer} ${c.label}`.toLowerCase().includes(query)) ?? [];

  return (
    <>
      <header className="bar">
        <input
          type="search"
          aria-label="Search accounts"
          placeholder="Search"
          autoComplete="off"
          spellCheck={false}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button className="primary" onClick={() => setOpen({ kind: "add" })}>
          Add
        </button>
        <button onClick={() => setOpen({ kind: "settings" })}>Settings</button>
        <button onClick={() => void api.lock()}>Lock</button>
      </header>

      <main>
        {codes?.length === 0 && (
          <div className="empty">
            <h1>No accounts yet</h1>
            <p className="muted">Open a site's 2FA setup page, then choose Add to scan its QR code from your screen.</p>
          </div>
        )}
        {codes && codes.length > 0 && shown.length === 0 && <p className="empty muted">No matches.</p>}
        <ul className="codes">
          {shown.map((account) => (
            <Row
              key={account.id}
              account={account}
              now={now}
              onCopy={() => void copy(account)}
              onBackupCodes={() => setOpen({ kind: "backupCodes", account })}
              onEdit={() => setOpen({ kind: "edit", account })}
              onDelete={() => setOpen({ kind: "delete", account })}
            />
          ))}
        </ul>
      </main>

      <div className="toast" role="status" hidden={!toast}>
        {toast}
      </div>

      {open?.kind === "add" && (
        <AddDialog onClose={close} onAdded={done} onReview={(preview) => setOpen({ kind: "review", preview })} />
      )}
      {open?.kind === "review" && <ReviewImport preview={open.preview} onClose={close} onDone={done} />}
      {open?.kind === "settings" && (
        <SettingsDialog
          onClose={close}
          onDone={done}
          onReview={(preview) => setOpen({ kind: "review", preview })}
        />
      )}
      {open?.kind === "backupCodes" && (
        <BackupCodesDialog account={open.account} onClose={close} onChanged={() => void reload()} />
      )}
      {open?.kind === "edit" && <EditDialog account={open.account} onClose={close} onDone={done} />}
      {open?.kind === "delete" && <DeleteDialog account={open.account} onClose={close} onDone={done} />}
    </>
  );
}

const nameOf = (a: Code) => a.issuer || a.label;

function spaced(code: string) {
  const middle = Math.ceil(code.length / 2);
  return `${code.slice(0, middle)} ${code.slice(middle)}`;
}

function Row(props: {
  account: Code;
  now: number;
  onCopy: () => void;
  onBackupCodes: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { account, now } = props;
  const left = Math.max(0, Math.min(account.period, account.expiresAt - now));
  const name = nameOf(account);
  return (
    <li className={left <= 5 ? "ending" : undefined}>
      <button className="code" onClick={props.onCopy} aria-label={`Copy code for ${name} ${account.label}`}>
        <span className="name">{name}</span>
        {account.issuer && account.label && <span className="label">{account.label}</span>}
        <span className="digits">{spaced(account.code)}</span>
        <progress max={account.period} value={left} aria-hidden="true" />
      </button>
      <div className="side">
        <span className="left">{Math.ceil(left)}s</span>
        <button className="link" onClick={props.onBackupCodes} aria-label={`Backup codes for ${name}`}>
          Backup codes{account.backupCodes > 0 && ` (${account.backupCodesUnused} left)`}
        </button>
        <button className="link" onClick={props.onEdit} aria-label={`Rename ${name}`}>
          Rename
        </button>
        <button className="link danger" onClick={props.onDelete} aria-label={`Delete ${name}`}>
          Delete
        </button>
      </div>
    </li>
  );
}

type DialogProps = { account: Code; onClose: () => void; onDone: (message: string) => void };

function EditDialog({ account, onClose, onDone }: DialogProps) {
  return (
    <Modal title="Rename account" onClose={onClose}>
      <SecretForm
        submit="Save"
        onSubmit={async (read) => {
          await api.renameAccount(account.id, read("issuer"), read("label"));
          onDone("Saved.");
        }}
      >
        <Field label="Service" name="issuer" defaultValue={account.issuer} autoFocus />
        <Field label="Account" name="label" defaultValue={account.label} />
      </SecretForm>
    </Modal>
  );
}

function DeleteDialog({ account, onClose, onDone }: DialogProps) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function remove() {
    setBusy(true);
    try {
      await api.deleteAccount(account.id);
      onDone("Account deleted.");
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return (
    <Modal title={`Delete ${nameOf(account)}?`} onClose={onClose}>
      <p>
        {account.backupCodes > 0 ? "Its key and backup codes are" : "Its key is"} removed from this app for good, and 2FA
        stays on at the service.{" "}
        <strong>Turn 2FA off there first, or you could be locked out.</strong>
      </p>
      <p className="error" role="alert">
        {error}
      </p>
      <div className="actions">
        <button onClick={onClose} autoFocus>
          Cancel
        </button>
        <button className="destroy" onClick={() => void remove()} disabled={busy}>
          Delete
        </button>
      </div>
    </Modal>
  );
}
