import { invoke } from "@tauri-apps/api/core";

export interface Code {
  id: string;
  issuer: string;
  label: string;
  code: string;
  period: number;
  /** Unix seconds. */
  expiresAt: number;
}

export interface ImportPreview {
  accounts: { index: number; issuer: string; label: string; duplicate: boolean }[];
  notes: string[];
}

export interface Settings {
  autoLockMinutes: number;
  clipboardSeconds: number;
}

export interface NewAccount {
  issuer: string;
  label: string;
  secret: string;
  algorithm: string;
  digits: number;
  period: number;
}

/** Every call the Rust side accepts. No stored secret key is ever returned. */
export const api = {
  status: () => invoke<{ exists: boolean; unlocked: boolean }>("status"),
  createVault: (password: string) => invoke<void>("create_vault", { password }),
  unlock: (password: string) => invoke<void>("unlock", { password }),
  lock: () => invoke<void>("lock"),
  touch: () => invoke<void>("touch"),
  listCodes: () => invoke<Code[]>("list_codes"),
  copyCode: (id: string) => invoke<number>("copy_code", { id }),
  addAccount: (account: NewAccount) => invoke<ImportPreview | null>("add_account", { account }),
  renameAccount: (id: string, issuer: string, label: string) =>
    invoke<void>("rename_account", { id, issuer, label }),
  deleteAccount: (id: string) => invoke<void>("delete_account", { id }),
  scanScreen: () => invoke<ImportPreview>("scan_screen"),
  scanImage: () => invoke<ImportPreview | null>("scan_image"),
  confirmImport: (selected: number[]) => invoke<number>("confirm_import", { selected }),
  cancelImport: () => invoke<void>("cancel_import"),
  getSettings: () => invoke<Settings>("get_settings"),
  setSettings: (settings: Settings) => invoke<void>("set_settings", { settings }),
  changePassword: (current: string, next: string) => invoke<void>("change_password", { current, new: next }),
  exportBackup: (password: string) => invoke<boolean>("export_backup", { password }),
  importBackup: (password: string) => invoke<ImportPreview | null>("import_backup", { password }),
};

export function errorText(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return typeof error === "string" ? error : "Something went wrong.";
}
