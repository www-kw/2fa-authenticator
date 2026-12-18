import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";

export interface Code {
  id: string;
  issuer: string;
  label: string;
  code: string;
  algorithm: "SHA1" | "SHA256" | "SHA512";
  period: number;
  /** Unix seconds. */
  expiresAt: number;
  backupCodes: number;
  backupCodesUnused: number;
  /** Unix seconds, or null for accounts saved before this was recorded. */
  addedAt: number | null;
  folderId: string | null;
}

export interface Folder {
  id: string;
  name: string;
  collapsed: boolean;
}

export type ListView = "standard" | "compact" | "grid";

/** Both lists are in the order they are shown. */
export interface Listing {
  listView: ListView;
  folders: Folder[];
  accounts: Code[];
}

/** The order of everything, as saved. It must name each folder and account once. */
export interface Layout {
  folders: string[];
  accounts: { id: string; folderId: string | null }[];
}

export interface BackupCode {
  code: string;
  used: boolean;
}

export interface ImportPreview {
  accounts: { index: number; issuer: string; label: string; duplicate: boolean; newBackupCodes: number }[];
  notes: string[];
}

export interface Settings {
  autoLockMinutes: number;
  clipboardSeconds: number;
  listView: ListView;
  checkUpdates: boolean;
}

/** A newer version than this one. */
export interface Update {
  version: string;
  /** Plain text, written by whoever published the release. */
  notes: string;
  /** False for a copy that wasn't set up with the installer. */
  canInstall: boolean;
}

export interface NewAccount {
  issuer: string;
  label: string;
  secret: string;
  algorithm: string;
  digits: number;
  period: number;
}

/**
 * Every call the Rust side accepts. Secret keys are never returned: copySecret
 * copies one without it passing through here. Backup codes are returned only by
 * getBackupCodes.
 */
export const api = {
  version: getVersion,
  /** Without `manual`, returns null when the user turned automatic checks off. */
  checkUpdate: (manual: boolean) => invoke<Update | null>("check_update", { manual }),
  /** Does not return if it works: the app closes and the installer restarts it. */
  installUpdate: () => invoke<void>("install_update"),
  status: () => invoke<{ exists: boolean; unlocked: boolean }>("status"),
  createVault: (password: string) => invoke<void>("create_vault", { password }),
  unlock: (password: string) => invoke<void>("unlock", { password }),
  lock: () => invoke<void>("lock"),
  touch: () => invoke<void>("touch"),
  listCodes: () => invoke<Listing>("list_codes"),
  copyCode: (id: string) => invoke<number>("copy_code", { id }),
  copySecret: (id: string) => invoke<number>("copy_secret", { id }),
  createFolder: (name: string) => invoke<void>("create_folder", { name }),
  renameFolder: (id: string, name: string) => invoke<void>("rename_folder", { id, name }),
  setFolderCollapsed: (id: string, collapsed: boolean) =>
    invoke<void>("set_folder_collapsed", { id, collapsed }),
  deleteFolder: (id: string) => invoke<void>("delete_folder", { id }),
  arrange: (layout: Layout) => invoke<void>("arrange", { layout }),
  addAccount: (account: NewAccount) => invoke<ImportPreview | null>("add_account", { account }),
  renameAccount: (id: string, issuer: string, label: string) =>
    invoke<void>("rename_account", { id, issuer, label }),
  deleteAccount: (id: string) => invoke<void>("delete_account", { id }),
  getBackupCodes: (id: string) => invoke<BackupCode[]>("get_backup_codes", { id }),
  addBackupCodes: (id: string, text: string, replace: boolean) =>
    invoke<void>("add_backup_codes", { id, text, replace }),
  setBackupCodeUsed: (id: string, code: string, used: boolean) =>
    invoke<void>("set_backup_code_used", { id, code, used }),
  deleteBackupCode: (id: string, code: string) => invoke<void>("delete_backup_code", { id, code }),
  copyBackupCode: (id: string, code: string) => invoke<number>("copy_backup_code", { id, code }),
  scanScreen: () => invoke<ImportPreview>("scan_screen"),
  scanImage: () => invoke<ImportPreview | null>("scan_image"),
  confirmImport: (selected: number[]) => invoke<{ added: number; updated: number }>("confirm_import", { selected }),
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
