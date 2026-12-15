# 2FA Authenticator

An offline TOTP authenticator for Windows, built with Tauri 2, Rust, React and TypeScript.

## Commands

Run these from the project folder. In PowerShell, use `npm.cmd` if `npm` is blocked by the script policy.

| Command | What it does |
|---|---|
| `npm ci` | Installs the exact locked npm packages |
| `npm run tauri dev` | Runs the app with live reload |
| `npm test` | Runs the Rust tests |
| `npm run tauri build -- --no-bundle` | Builds `src-tauri/target/release/twofa-authenticator.exe` |
| `npm run tauri build` | Also builds the installer in `src-tauri/target/release/bundle/nsis` (downloads NSIS the first time) |

Debug builds use a separate vault if `TWOFA_VAULT_DIR` is set. Without it they open your real vault.

## Where data lives

`%LOCALAPPDATA%\local.twofa.authenticator\vault.2fa`

There is no password recovery. Save a backup from Settings > Backup and restore, and keep the file and its password
somewhere other than this PC.

Uninstalling keeps the vault unless you tick "Also delete my vault". That text is set in
`src-tauri/installer/English.nsh`.

## How it is protected

- **Vault and backups:** Argon2id (128 MiB, 3 passes) derives the key and XChaCha20-Poly1305 encrypts the file. The
  byte layout is documented in `src-tauri/src/vault.rs`.
- **Interface:** treated as untrusted. It receives names and current codes, never secret keys: copying a
  key happens in Rust, and the asterisks shown for it are always the same length. Backup codes are the one
  stored secret it can ask for, one account at a time, so that it can show them. It can call only the
  commands listed in `src-tauri/capabilities/main.json`, and cannot load remote content, navigate away or open windows.
- **Locking:** after a period without use, and when Windows locks, sleeps or switches user.
- **Clipboard:** copied codes and keys are kept out of clipboard history and cloud sync, then cleared.
- **Screen:** the window is hidden from most screenshots and screen sharing. Dragging in the list is drawn inside the
  window, because the preview Windows draws for a normal drag would not be hidden.

## What it does not protect against

- Malware on the PC, which could log the master password or read memory while the vault is unlocked.
- Phishing sites that ask for a code.
- Losing the vault: backup codes stored here are lost with it, so keep another copy outside this PC.
- Someone replacing the vault file with an older copy of itself.
- Traces in memory that cannot be wiped, such as passwords typed into the WebView or memory paged to disk.

## Releasing a version

1. Change `version` in `src-tauri/Cargo.toml`. It is set nowhere else, and Settings shows it.
2. Describe the changes in `CHANGELOG.md`.
3. Run `npm run tauri build`, which also updates `Cargo.lock`, then `npm test`.
4. Commit, then tag the commit: `git tag -a v0.2.0 -m "Version 0.2.0"`.

## Vault file versions

The app opens files from older versions and upgrades them the next time it saves. Older copies of the app refuse newer
files, because they would drop what they don't know about.

| Version | Added |
|---|---|
| 1 | Accounts |
| 2 | Backup codes |
| 3 | Folders and manual order |

## Logos

Service logos come from [Simple Icons](https://simpleicons.org) and are bundled, so showing one never uses the network.
They are trademarks of their owners and are used only to identify your accounts. To add one, edit
`src/ServiceLogo.tsx`.

## Adding a command

Update all three, or Tauri will refuse the call: the handler in `src-tauri/src/lib.rs`, the list in
`src-tauri/build.rs`, and the permissions in `src-tauri/capabilities/main.json`.
