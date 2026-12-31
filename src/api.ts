import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import type { Theme } from "./theme";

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
  /** Chosen by the user. Without one, the logo is picked from the name. */
  logo: Logo | null;
  /** Favourites are also listed at the top of the home page. */
  favourite: boolean;
}

/**
 * A chosen logo: the name of one built into this interface, or a small PNG as
 * base64, which the Rust side drew itself from a picture the user picked.
 */
export interface Logo {
  kind: "builtin" | "image";
  value: string;
}

export interface LogoTarget {
  kind: "account" | "folder";
  id: string;
}

export interface Folder {
  id: string;
  name: string;
  collapsed: boolean;
  /** Without one, a folder icon is shown. */
  logo: Logo | null;
}

/** The dark squares of a QR code as one SVG path, on a grid of `size` by `size`. */
export interface QrCode {
  size: number;
  path: string;
}

export type ListView = "standard" | "compact" | "grid";

/** Both lists are in the order they are shown. */
export interface Listing {
  listView: ListView;
  /** Whether the Favourites section is folded away. */
  favouritesCollapsed: boolean;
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
  favouritesCollapsed: boolean;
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
 * Every call the Rust side accepts. Secret keys are not returned as text:
 * copySecret copies one without it passing through here. Two calls do return
 * secrets, for one account at a time, because their whole purpose is to show
 * them: getBackupCodes, and accountQr, whose picture holds the secret key.
 */
export const api = {
  version: getVersion,
  /** Kept outside the vault, so it can be read while locked. */
  getTheme: () => invoke<Theme>("get_theme"),
  setTheme: (theme: Theme) => invoke<void>("set_theme", { theme }),
  /** `fresh` asks GitHub again instead of reusing a recent answer. Null when the user turned checks off. */
  checkUpdate: (fresh: boolean) => invoke<Update | null>("check_update", { fresh }),
  /** Does not return if it works: the app closes and the installer restarts it. */
  installUpdate: () => invoke<void>("install_update"),
  /** `waitSeconds` is how long until a password may be tried, after too many wrong ones. */
  status: () => invoke<{ exists: boolean; unlocked: boolean; waitSeconds: number }>("status"),
  createVault: (password: string) => invoke<void>("create_vault", { password }),
  unlock: (password: string) => invoke<void>("unlock", { password }),
  lock: () => invoke<void>("lock"),
  /** For the window's own frame. Moving starts with the mouse button down, and ends when it is let go. */
  windowDrag: () => invoke<void>("window_drag"),
  windowMinimize: () => invoke<void>("window_minimize"),
  windowClose: () => invoke<void>("window_close"),
  touch: () => invoke<void>("touch"),
  listCodes: () => invoke<Listing>("list_codes"),
  copyCode: (id: string) => invoke<number>("copy_code", { id }),
  copySecret: (id: string) => invoke<number>("copy_secret", { id }),
  accountQr: (id: string) => invoke<QrCode>("account_qr", { id }),
  /** `name` is one of this interface's own logos, or null for the automatic one. */
  setFavourite: (id: string, favourite: boolean) => invoke<void>("set_favourite", { id, favourite }),
  setLogo: (target: LogoTarget, name: string | null) => invoke<void>("set_logo", { target, name }),
  /** Opens a file dialog. Resolves to false if the user closed it. */
  chooseLogoImage: (target: LogoTarget) => invoke<boolean>("choose_logo_image", { target }),
  /** For something not saved yet. Opens a file dialog, and saves nothing. Null if the user closed it. */
  pickLogoImage: () => invoke<Logo | null>("pick_logo_image"),
  /** The accounts named are moved into the new folder. A null logo is the automatic one. */
  createFolder: (name: string, accounts: string[], logo: Logo | null) =>
    invoke<void>("create_folder", { name, accounts, logo }),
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
  /** The user draws a box on the screen. Null when they give up. */
  scanArea: () => invoke<ImportPreview | null>("scan_area"),
  confirmImport: (selected: number[]) => invoke<{ added: number; updated: number }>("confirm_import", { selected }),
  cancelImport: () => invoke<void>("cancel_import"),
  /**
   * How many wrong passwords in a row are let through before a wait: 0 for never a wait, or 3, 5
   * or 10. Kept outside the vault, as it is needed while locked. It can be set only while unlocked.
   */
  getWrongPasswordLimit: () => invoke<number>("get_wrong_password_limit"),
  setWrongPasswordLimit: (limit: number) => invoke<void>("set_wrong_password_limit", { limit }),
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
