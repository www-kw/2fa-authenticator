# Changelog

Versions are MAJOR.MINOR.PATCH. New features raise the middle number and fixes raise the last. A release that changes
the vault file says so, because older versions of the app can't open the new file.

## 1.2.0 - 2026-12-30

The vault file is unchanged.

### Added

- A wait after too many wrong passwords. After five wrong ones in a row the lock screen takes no password for 30
  seconds, and each further wrong one doubles the wait, up to 15 minutes. The lock screen counts the time down.
  Closing the app does not end a wait, and the right password clears the count. "Wrong password delay" in Settings
  sets the limit to 3, 5 or 10, or turns the wait off, and can be changed only while the vault is open. The count is
  kept in `prefs.json` beside the vault. This slows down someone guessing at the keyboard. It does not protect
  against someone who can change files on the PC.
- The app's own tooltips, in place of the ones Windows draws: a small dark label that shows when the pointer rests
  on a control, or when the Tab key lands on one. They show inside sheets too.

### Changed

- The Lock button slides to the lock screen, as unlocking slides away from it. A lock the app makes by itself, when
  it was left unused or Windows locked, still switches at once, so that codes do not stay on screen.
- Opening and closing the search is animated: the search field drops into the place of the title, and the list is
  uncovered from the top down.

## 1.1.0 - 2026-12-30

The vault file is unchanged.

### Changed

- A new app icon: the shield with a tick that the window frame shows, in the app's blue on a dark tile. The program,
  the taskbar, the installer and shortcuts use it, and the mark at the top of the home screen is the same shield.
  Windows may go on showing the old icon on a pinned button or a shortcut for a while.
- No scroll bars. A page or list that is longer than its place still scrolls, by the mouse wheel, touch and the
  keyboard, and the page now uses the full width of the window.

### Fixed

- The keyboard scrolls the page again. Since 0.9.0 the arrow keys, Page Up, Page Down, Home, End and Space did
  nothing when no control had the keyboard, or when the add button had it. Text fields and open sheets keep these
  keys for themselves.

## 1.0.0 - 2026-12-30

The vault file is unchanged.

### Added

- Select an area of the screen. On the Add account page, "Select an area of the screen" dims every monitor, as a
  screen capture tool does, and you drag a box around the QR code. Only what is inside the box is read. Esc or a
  right-click cancels. The app's own window steps out of the way while you select. The windows that dim the screen
  are see-through and are shown no picture of it: they only report where the box was drawn, and can call nothing
  else in the app.

### Fixed

- QR codes that are drawn for their looks are now read: dots in place of squares, round corners on the three big
  squares, a logo over the middle. Cloudflare shows its setup code this way. The app found such a code and then
  could not read it, and said that no QR code was found. A second reader is now used beside the first, for a
  picture file and for the screen.

### Changed

- Scanning the screen is quicker, most of all with more than one monitor. The quick ways of reading are tried on
  every monitor first. The slow way, on an enlarged copy for small or blurred codes, is used only when nothing
  was found, and enlarging itself takes a fraction of the time.

## 0.9.0 - 2026-12-30

The vault file is unchanged.

### Added

- A logo can be chosen for a folder while it is being made, in the New folder sheet.

### Changed

- New colors: neutral dark gray with a blue accent, in place of violet. The light theme has the same change.
- The lock screen has a new picture: the dial of a vault, in three dimensions. Every key you press turns it, one way
  and then the other. It spins while the password is checked, goes back to zero with a shake and a red light when
  the password is wrong, and runs round to zero with a green light and turns to face you when it is right. As
  before, the picture is told that a key was pressed, never which one, and how far the dial turns depends only on
  how many keys came before. It keeps still while another window is in use.
- New pictures at the top of the Save backup, Restore and Change master password pages: thin line drawings with
  one quiet movement each, in place of the icons that floated and twinkled.
- Password fields have no blinking line. The field is lit while you type in it.
- Every dialog is now a sheet that slides up from the bottom of the window. Close it with its button, Escape, a
  click outside it, or by pulling it down by its top.
- The accounts in the New folder sheet are a compact list, one line each.
- Panels are flat on every page: one plain color and a thin outline, with no glass, shine or glow. Corners are less
  rounded. Only what floats over the page, such as a sheet or a message, still blurs what is behind it.
- Folders follow the view, and are the same size as the account cards in it. In the grid view folders are tiles too,
  two side by side. One that is open becomes a tray across the window, which holds its tile and then its accounts.
  Folders and accounts can be dragged in the grid as before.
- What a search finds is listed in the compact form, whichever view is chosen, so that more of it is in view.
- In Settings, "Backup codes left" is now "Backup codes", which fits on one line.
- The window has its own frame in place of the one Windows draws: a slim bar in the app's colors with its name
  and the buttons to minimize and close. Drag the bar to move the window. The bar stays in use while a sheet is
  open. The space for the pages is the same as before, and they scroll under the bar. The interface can ask for
  those three things only: to move, minimize or close its window.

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
