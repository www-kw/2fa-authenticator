# 2FA Authenticator

A TOTP authenticator for Windows, built with Tauri 2, Rust, React and TypeScript. Its only use of the internet is
checking for its own updates, which can be turned off in Settings.

## Commands

Run these from the project folder. In PowerShell, use `npm.cmd` if `npm` is blocked by the script policy.

| Command | What it does |
|---|---|
| `npm ci` | Installs the exact locked npm packages |
| `npm run tauri dev` | Runs the app with live reload |
| `npm test` | Runs the Rust tests |
| `npm run tauri build -- --no-bundle` | Builds `src-tauri/target/release/twofa-authenticator.exe` |
| `npm run release` | Tests, builds and signs the installer, and writes it with `latest.json` to `release/` |
| `npm run upload` | Publishes those two files as a GitHub release for the version's tag |

A plain `npm run tauri build` stops at the signing step unless the signing key is in `TAURI_SIGNING_PRIVATE_KEY`. Use
`npm run release`, which reads the key itself.

Debug builds use a separate vault if `TWOFA_VAULT_DIR` is set. Without it they open your real vault.

## Where data lives

`%LOCALAPPDATA%\local.twofa.authenticator\vault.2fa`

Beside it, `prefs.json` holds, as plain text, what has to be known while the vault is locked: the chosen theme, as
the lock screen is drawn before any password is entered, and the count of wrong passwords with the limit set for
them. A missing or damaged `prefs.json` means the dark theme and a limit of five. It is not part of a backup.

After that many wrong passwords in a row, the app refuses to look at another for 30 seconds, and each further wrong
one doubles the wait, up to 15 minutes. Closing the app does not end a wait, and the right password clears the count.
The limit is in Settings (off, 3, 5 or 10) and can be changed only while the vault is open. This slows down someone
guessing at the keyboard. It does not protect against someone who can change files on the PC: they could empty
`prefs.json`, and could as well copy the vault and guess elsewhere, where only the strength of the password counts.

There is no password recovery. Save a backup from Settings > Backup and restore, and keep the file and its password
somewhere other than this PC.

Uninstalling keeps the vault unless you tick "Also delete my vault". That text is set in
`src-tauri/installer/English.nsh`.

When the app updates itself it starts the new installer and exits. `src-tauri/installer/hooks.nsh` makes that
installer wait until the app has finished closing, because Windows cannot shut down a program that is already
closing, and the update would stop with "Failed to kill 2FA Authenticator".

## How it is protected

- **Vault and backups:** Argon2id (128 MiB, 3 passes) derives the key and XChaCha20-Poly1305 encrypts the file. The
  byte layout is documented in `src-tauri/src/vault.rs`.
- **Interface:** treated as untrusted. It receives names and current codes, and never a secret key as text: copying a
  key happens in Rust, and the asterisks shown for it are always the same length. It can ask for two stored secrets,
  one account at a time, because showing them is the point: backup codes, and the QR code of an account's setup key,
  which anyone who sees it can scan. It can call only the commands listed in `src-tauri/capabilities/main.json`, and
  cannot load remote content, navigate away or open windows. It draws the window's frame, and for that it can ask
  for the window to be moved while the mouse button is held, minimized or closed, and nothing more. The see-through
  windows that cover the screen while you select an area of it are a second, smaller interface with its own list,
  `src-tauri/capabilities/pick.json`: they can report where the box was drawn or that you gave up. They are never
  given a picture of the screen, which is taken in Rust once they are closed.
- **Locking:** after a period without use, and when Windows locks, sleeps or switches user.
- **Clipboard:** copied codes and keys are kept out of clipboard history and cloud sync, then cleared.
- **Updates:** the app downloads one small file from this repository's latest GitHub release, after you unlock and
  when you open Settings, to learn whether a newer version exists. It sends nothing about you or your accounts. It
  installs an update only when you ask, and only if the installer carries a signature made with the key described
  below, for a version newer than the one running. The interface cannot start a download from anywhere else: the
  address and the key are built in.
- **Screen:** the window is hidden from most screenshots and screen sharing. Dragging in the list is drawn inside the
  window, because the preview Windows draws for a normal drag would not be hidden.

## What it does not protect against

- Malware on the PC, which could log the master password or read memory while the vault is unlocked.
- Phishing sites that ask for a code.
- Losing the vault: backup codes stored here are lost with it, so keep another copy outside this PC.
- Someone replacing the vault file with an older copy of itself.
- Someone who has the update signing key and can also publish to this repository: every copy would accept their
  update. GitHub alone being compromised is not enough, because the key is not kept there.
- Traces in memory that cannot be wiped, such as passwords typed into the WebView or memory paged to disk.

## Releasing a version

1. Change `version` in `src-tauri/Cargo.toml`. It is set nowhere else. Settings and the lock screen show it.
2. Describe the changes in `CHANGELOG.md`. The section for the version becomes the notes shown before updating.
3. Run `npm run release`. It runs the tests, updates `Cargo.lock`, builds and signs the installer, checks the
   signature the way an installed copy would, and writes the installer and `latest.json` to `release/`.
4. Commit, tag the commit and push both: `git tag -a v0.4.0 -m "Version 0.4.0"`.
5. Run `npm run upload`. It creates the GitHub release for the tag, attaches both files from `release/` and checks
   that what GitHub now serves is what was built. Until then nobody is offered the update. It needs
   [GitHub's command-line tool](https://cli.github.com), signed in with `gh auth login`, and it refuses to run if
   the tag is not the current commit. `npm run upload -- --dry-run` checks everything and uploads nothing.

To do step 5 by hand instead: on GitHub, create a release from the tag and attach both files. Installed copies read
`latest.json` from the latest full release, so don't mark it as a pre-release.

### The signing key

Installed copies accept an update only if it was signed with the key in `~/.tauri/twofa-authenticator.key` (or the
file named by `TWOFA_SIGNING_KEY`). Its public half is in `src-tauri/tauri.conf.json`.

- Keep it out of the repository and off GitHub. Anyone who has it can sign an update that every copy will accept.
- Keep a copy somewhere other than this PC. If it is lost, installed copies can never update themselves again: a new
  key means everyone installs the next version by hand.

Version 0.3.0 and older have no updater and must be updated by running the new installer.

## Vault file versions

The app opens files from older versions and upgrades them the next time it saves. Older copies of the app refuse newer
files, because they would drop what they don't know about.

| Version | Added |
|---|---|
| 1 | Accounts |
| 2 | Backup codes |
| 3 | Folders and manual order |
| 4 | Chosen logos |
| 5 | Favourites |

## Logos

Service logos come from [Simple Icons](https://simpleicons.org) and are bundled, so showing one never uses the network.
They are trademarks of their owners and are used only to identify your accounts. To add one, edit
`src/ServiceLogo.tsx`.

A logo is picked from the account's name unless you choose one, for an account or a folder. A picture of your own is
decoded in Rust and drawn again at 128 pixels or less, and only that copy is kept, inside the vault. The interface
never sees the file you picked. For a folder that is still being made there is nowhere to keep the copy yet, so it
is handed to the interface and comes back with the folder, where it is drawn once more before it is kept.

## Adding a command

Update all three, or Tauri will refuse the call: the handler in `src-tauri/src/lib.rs`, the list in
`src-tauri/build.rs`, and the permissions in `src-tauri/capabilities/main.json`.
