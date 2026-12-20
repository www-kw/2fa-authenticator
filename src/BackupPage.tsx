import { useState } from "react";
import { api, type ImportPreview } from "./api";
import { HeroArt } from "./HeroArt";
import { Icon } from "./icons";
import { checkNewPassword, Field, Page, SecretForm } from "./ui";

export function BackupPage(props: {
  onBack: () => void;
  onDone: (message: string) => void;
  onReview: (preview: ImportPreview) => void;
}) {
  const [restoring, setRestoring] = useState(false);

  return (
    <Page title="Backup and restore" onBack={props.onBack}>
      <div className="segments">
        <button aria-pressed={!restoring} onClick={() => setRestoring(false)}>
          <Icon name="download" size={18} />
          Save
        </button>
        <button aria-pressed={restoring} onClick={() => setRestoring(true)}>
          <Icon name="upload" size={18} />
          Restore
        </button>
      </div>

      {restoring ? (
        <div className="stack" key="restore">
          <HeroArt kind="restore" />
          <p className="muted">Adds accounts from a backup. Nothing you already have is removed.</p>
          <SecretForm
            submit="Choose backup…"
            onSubmit={async (read) => {
              const preview = await api.importBackup(read("password"));
              if (preview) props.onReview(preview);
            }}
          >
            <Field label="Backup password" name="password" type="password" required autoFocus />
          </SecretForm>
        </div>
      ) : (
        <div className="stack" key="save">
          <HeroArt kind="backup" />
          <p className="muted">
            Saves an encrypted copy of all accounts, folders and backup codes. Keep the file and its password somewhere
            other than this PC.
          </p>
          <SecretForm
            submit="Save backup…"
            onSubmit={async (read) => {
              checkNewPassword(read("password"), read("repeat"));
              if (await api.exportBackup(read("password"))) props.onDone("Backup saved.");
            }}
          >
            <Field
              label="Backup password"
              name="password"
              type="password"
              required
              autoFocus
              hint="At least 12 characters."
            />
            <Field label="Repeat password" name="repeat" type="password" required />
          </SecretForm>
        </div>
      )}
    </Page>
  );
}
