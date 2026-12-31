import { useCallback, useEffect, useRef, useState } from "react";
import { AccountPage } from "./AccountPage";
import { AddPage, ReviewImport, SetupKeyPage } from "./AddPage";
import { api, errorText, type Code, type Folder, type ImportPreview, type Layout, type Listing, type ListView, type Update } from "./api";
import { BackupCodesPage } from "./BackupCodesPage";
import { BackupPage } from "./BackupPage";
import { Home } from "./Home";
import { layoutOf, placeAccount } from "./layout";
import { PasswordPage } from "./PasswordPage";
import { SettingsPage } from "./SettingsPage";
import { slide } from "./slide";
import { UpdateDialog } from "./UpdateCard";
import { RingGradient, Toast, type Message } from "./ui";

type View =
  | { name: "home" | "add" | "key" | "settings" | "backup" | "password" }
  | { name: "account" | "backupCodes"; id: string };

const TOUCH_EVERY_MS = 10_000;
const REVEAL_MS = 15_000;

/** The version already announced, so unlocking again doesn't repeat it. */
let announced = "";

export function Accounts({ onLocked, onLock }: { onLocked: () => Promise<void>; onLock: () => void }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [view, setView] = useState<View>({ name: "home" });
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [search, setSearch] = useState<string | null>(null);
  const [toast, setMessage] = useState<Message>({ text: "", turn: 0 });
  const setToast = useCallback((text: string) => setMessage((now) => ({ text, turn: now.turn + 1 })), []);
  const [copiedId, setCopiedId] = useState("");
  /** The one account whose code is shown instead of asterisks. */
  const [revealedId, setRevealedId] = useState("");
  const [update, setUpdate] = useState<Update | null>(null);
  /** Whether the dialog that offers the update is open. */
  const [offering, setOffering] = useState(false);
  const homeScroll = useRef(0);

  useEffect(() => {
    // Being offline, or having checks turned off, is not worth a message.
    const show = (found: Update | null) => {
      setUpdate(found);
      if (!found || announced === found.version) return;
      announced = found.version;
      setToast(`Version ${found.version} is available.`);
    };
    api.checkUpdate(false).then(show, () => {});
  }, []);

  const reload = useCallback(async () => {
    try {
      setListing(await api.listCodes());
    } catch {
      // The only way listing fails is that the vault is locked.
      await onLocked();
    }
  }, [onLocked]);

  useEffect(() => void reload(), [reload]);

  // Fetch new codes as soon as any shown code expires.
  const nextExpiry = listing?.accounts.length ? Math.min(...listing.accounts.map((c) => c.expiresAt)) : null;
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
    if (!toast.text) return;
    const timer = setTimeout(() => setToast(""), 4000);
    return () => clearTimeout(timer);
  }, [toast, setToast]);

  useEffect(() => {
    if (!copiedId) return;
    const timer = setTimeout(() => setCopiedId(""), 1800);
    return () => clearTimeout(timer);
  }, [copiedId]);

  useEffect(() => {
    if (!revealedId) return;
    const timer = setTimeout(() => setRevealedId(""), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [revealedId]);
  const reveal = (id: string) => setRevealedId((now) => (now === id ? "" : id));

  const open = (next: View) => slide("forward", () => setView(next));
  const back = (next: View) => slide("back", () => setView(next));
  const goHome = () => back({ name: "home" });
  const goSettings = () => back({ name: "settings" });
  /** Opening and closing the search is animated. Typing in it is not. */
  const changeSearch = useCallback(
    (next: string | null) => {
      if ((next === null) === (search === null)) setSearch(next);
      else slide("search", () => setSearch(next));
    },
    [search],
  );

  const done = (message: string) => {
    slide("back", () => {
      setPreview(null);
      setView({ name: "home" });
      setToast(message);
    });
    void reload();
  };
  const saved = (message: string) => {
    setToast(message);
    void reload();
  };

  async function copySecret(id: string) {
    try {
      const seconds = await api.copySecret(id);
      setToast(`Secret key copied. Clears in ${seconds} seconds.`);
    } catch (e) {
      setToast(errorText(e));
    }
  }

  async function arrange(layout: Layout) {
    try {
      await api.arrange(layout);
    } catch (e) {
      setToast(errorText(e));
    }
    await reload();
  }

  async function toggleFolder({ id, collapsed }: Folder) {
    const flip = (f: Folder) => (f.id === id ? { ...f, collapsed: !collapsed } : f);
    setListing((now) => now && { ...now, folders: now.folders.map(flip) });
    try {
      await api.setFolderCollapsed(id, !collapsed);
    } catch (e) {
      setToast(errorText(e));
      await reload();
    }
  }

  async function toggleFavourite({ id, favourite }: Code) {
    const flip = (c: Code) => (c.id === id ? { ...c, favourite: !favourite } : c);
    setListing((now) => now && { ...now, accounts: now.accounts.map(flip) });
    try {
      await api.setFavourite(id, !favourite);
      setToast(favourite ? "Removed from favourites." : "Added to favourites.");
    } catch (e) {
      setToast(errorText(e));
      await reload();
    }
  }

  async function toggleFavourites() {
    const collapsed = !listing?.favouritesCollapsed;
    setListing((now) => now && { ...now, favouritesCollapsed: collapsed });
    try {
      await api.setSettings({ ...(await api.getSettings()), favouritesCollapsed: collapsed });
    } catch (e) {
      setToast(errorText(e));
      await reload();
    }
  }

  async function changeView(listView: ListView) {
    setListing((now) => now && { ...now, listView });
    try {
      await api.setSettings({ ...(await api.getSettings()), listView });
    } catch (e) {
      setToast(errorText(e));
      await reload();
    }
  }

  async function copy(account: Code) {
    try {
      const seconds = await api.copyCode(account.id);
      setCopiedId(account.id);
      setToast(`Code copied. Clears in ${seconds} seconds.`);
    } catch (e) {
      setToast(errorText(e));
    }
  }

  const account = "id" in view ? listing?.accounts.find((c) => c.id === view.id) : undefined;
  return (
    <>
      <RingGradient />
      {view.name === "home" && (
        <Home
          listing={listing}
          now={now}
          search={search}
          copiedId={copiedId}
          revealedId={revealedId}
          update={update}
          scroll={homeScroll}
          onSearch={changeSearch}
          onLock={onLock}
          onCopy={(a) => void copy(a)}
          onReveal={({ id }) => reveal(id)}
          onView={(listView) => void changeView(listView)}
          onOpen={({ id }) => open({ name: "account", id })}
          onAdd={() => open({ name: "add" })}
          onSettings={() => {
            // The notice about a new version would sit on top of the button that installs it.
            setToast("");
            open({ name: "settings" });
          }}
          onUpdate={() => {
            setToast("");
            setOffering(true);
          }}
          onArrange={arrange}
          onToggleFolder={(folder) => void toggleFolder(folder)}
          onToggleFavourites={() => void toggleFavourites()}
          onFoldersChanged={saved}
        />
      )}
      {view.name === "add" && (
        <AddPage onBack={goHome} onEnterKey={() => open({ name: "key" })} onReview={setPreview} />
      )}
      {view.name === "key" && <SetupKeyPage onBack={() => back({ name: "add" })} onAdded={done} onReview={setPreview} />}
      {view.name === "settings" && (
        <SettingsPage
          listing={listing}
          update={update}
          onUpdateChecked={setUpdate}
          onBack={goHome}
          onBackup={() => open({ name: "backup" })}
          onPassword={() => open({ name: "password" })}
        />
      )}
      {view.name === "backup" && <BackupPage onBack={goSettings} onDone={done} onReview={setPreview} />}
      {view.name === "password" && <PasswordPage onBack={goSettings} onDone={done} />}
      {view.name === "account" && account && (
        <AccountPage
          account={account}
          folders={listing?.folders ?? []}
          now={now}
          copied={copiedId === account.id}
          revealed={revealedId === account.id}
          onBack={goHome}
          onCopy={() => void copy(account)}
          onReveal={() => reveal(account.id)}
          onCopySecret={() => void copySecret(account.id)}
          onBackupCodes={() => open({ name: "backupCodes", id: account.id })}
          onFavourite={() => void toggleFavourite(account)}
          onFolder={(folderId) => {
            if (listing) void arrange(placeAccount(layoutOf(listing), account.id, folderId, Infinity));
          }}
          onSaved={saved}
          onDeleted={done}
        />
      )}
      {view.name === "backupCodes" && account && (
        <BackupCodesPage
          account={account}
          onBack={() => back({ name: "account", id: account.id })}
          onChanged={() => void reload()}
        />
      )}

      {offering && update && <UpdateDialog update={update} onClose={() => setOffering(false)} />}
      {preview && <ReviewImport preview={preview} onClose={() => setPreview(null)} onDone={done} />}
      <Toast message={toast} className={view.name === "home" ? "toast beside-fab" : "toast"} />
    </>
  );
}
