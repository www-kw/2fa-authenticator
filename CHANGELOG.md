# Changelog

Versions are MAJOR.MINOR.PATCH. While the app is below 1.0, new features raise the middle number and fixes raise the
last. A release that changes the vault file says so, because older versions of the app can't open the new file.

## 0.8.0 - 2026-12-20

The vault file is unchanged.

### Added

- Themes. Settings has a Theme choice: As Windows, Light or Dark. The title bar changes with it, and the lock screen
  uses it too. The app stays dark until you choose otherwise. The choice is kept in a small file beside the vault,
  not inside it, because the lock screen needs it before any password is entered.
- The lock screen shows the app's version, and a moving picture that reacts as you type the password, while it is
  being checked, and when it is wrong. The picture is told that a key was pressed, never which one.
- Pictures at the top of the Save backup, Restore and Change master password pages.
- A search field over the list of accounts in the New folder dialog. Accounts you ticked stay ticked while you
  search for others.

### Changed

- A new look: panels of frosted glass over a softly colored background, with edge highlights, and codes that glow.
- Password fields show larger, heavier dots.
- Every dialog fades and scales in when it opens, and out again when it closes.
- Windows' "Animation effects" setting, when off, also stills the new pictures and dialog animations.

## 0.7.0 - 2026-12-19

Vault file version 5. Version 0.6.0 and older can't open a vault once this version has saved it.

### Added

- Favourites. The star on an account's page adds it to a Favourites section at the top of the home page, and removes
  it again. The section folds away like a folder, and stays folded until you open it. A favourite also stays where it
  was in the list, marked with a small star, and Favourites follow the order of the list. Favourites are kept in
  backups.

## 0.6.0 - 2026-12-18

### Changed

- Settings looks for a new version by itself each time it opens, and shows a spinner while it does. The "Check for
  updates" button is gone.
- When a new version is available, an update button appears above the add button on the home page. It opens a dialog
  with the release notes and the "Update and restart" button. Nothing is downloaded before that button is pressed.
- The "Check for updates" switch now covers both checks. When it is off the app contacts nothing, and Settings says
  that checks are turned off.

## 0.5.1 - 2026-12-18

### Fixed

- Updating sometimes stopped with "Failed to kill 2FA Authenticator". The installer started its check while the app
  was still closing. It now waits for the app to finish closing first. Nothing was lost when this happened: pressing
  Update again worked.

## 0.5.0 - 2026-12-18

**Vault file version 4.** Your vault is upgraded the first time this version saves it. Version 0.4.0 and older can't
open it after that.

### Added

- A QR code button on each account's page, so another authenticator app can scan the account in. The code closes by
  itself after a minute.
- Ticking the accounts to put in a folder while creating it.
- Choosing the logo of an account or folder: one of the built-in logos and icons, or a picture of your own.
- An overview at the top of Settings: accounts, folders and backup codes left.

### Changed

- Messages at the bottom of the window slide in and out.

## 0.4.0 - 2026-12-18

### Added

- Updates. The app asks GitHub for a newer version when you unlock it, tells you, and installs it only when you press
  Update and restart in Settings. The check can be turned off in Settings.

### Changed

- The app is no longer fully offline: the update check is its one use of the internet. Your accounts and codes are
  never sent anywhere.

## 0.3.0 - 2026-12-15

### Added

- Codes show as asterisks. Double-click to show one for 15 seconds. One click still copies.
- Standard, compact and grid views.
- An installer, which needs no administrator rights.

### Changed

- The Add button is at the bottom right, and New folder is beside the title.
- The window is narrower and can't be resized or maximized.

### Fixed

- The first click after dragging an account was sometimes ignored.

## 0.2.0 - 2026-12-15

**Vault file version 3.** Your vault is upgraded the first time this version saves it. Version 0.1.0 can't open it after
that.

### Added

- Folders, and your own order for accounts and folders, by dragging or with Alt+Up and Alt+Down.
- Copying an account's secret key.
- Service logos, search (Ctrl+F) and the date each account was added.
- Slide animation between pages.
- The app's version in Settings.

### Changed

- New dark design, with a round Add button.
- Accounts keep the order you give them instead of being sorted alphabetically.
- Backup and restore, and changing the master password, have their own pages.

### Fixed

- Small, dense or closely cropped QR codes were reported as "No QR code was found".
- Dialogs opened with the keyboard on the close button instead of the first field.

## 0.1.0 - 2026-12-15

Vault file version 2.

First version: TOTP codes in an encrypted vault, adding accounts by screen scan, image or setup key, Google
Authenticator exports, backup codes, encrypted backups, automatic locking and clipboard clearing.
