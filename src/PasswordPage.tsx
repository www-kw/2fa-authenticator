import { api } from "./api";
import { HeroArt } from "./HeroArt";
import { checkNewPassword, Field, Page, SecretForm } from "./ui";

export function PasswordPage({ onBack, onDone }: { onBack: () => void; onDone: (message: string) => void }) {
  return (
    <Page title="Change master password" onBack={onBack}>
      <HeroArt kind="password" />
      <p className="muted">
        It can't be recovered if you forget it. Backups you already saved keep their own password.
      </p>
      <SecretForm
        submit="Change password"
        onSubmit={async (read) => {
          checkNewPassword(read("next"), read("repeat"));
          await api.changePassword(read("current"), read("next"));
          onDone("Master password changed.");
        }}
      >
        <Field label="Current password" name="current" type="password" required autoFocus />
        <Field label="New password" name="next" type="password" required hint="At least 12 characters." />
        <Field label="Repeat new password" name="repeat" type="password" required />
      </SecretForm>
    </Page>
  );
}
