import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { api, errorText, type Code, type Folder, type Layout, type Listing, type ListView, type Logo, type Update } from "./api";
import { CodeButton, Digits } from "./CodeButton";
import { nameOf, secondsLeft } from "./format";
import { AppMark, Icon, type IconName } from "./icons";
import { LogoPicker } from "./LogoPicker";
import { ServiceLogo } from "./ServiceLogo";
import { ErrorText, Field, IconButton, Modal, Ring, SecretForm } from "./ui";
import { useArrange } from "./useArrange";

/** In the order the view button goes through them. */
const VIEWS: { view: ListView; name: string; icon: IconName }[] = [
  { view: "standard", name: "Standard", icon: "viewStandard" },
  { view: "compact", name: "Compact", icon: "viewCompact" },
  { view: "grid", name: "Grid", icon: "viewGrid" },
];

export function Home(props: {
  listing: Listing | null;
  now: number;
  search: string | null;
  copiedId: string;
  revealedId: string;
  /** A newer version that is waiting to be installed. */
  update: Update | null;
  /** Where the list was, so going back returns to the same place. */
  scroll: { current: number };
  onSearch: (text: string | null) => void;
  onLock: () => void;
  onCopy: (account: Code) => void;
  onReveal: (account: Code) => void;
  onView: (view: ListView) => void;
  onOpen: (account: Code) => void;
  onAdd: () => void;
  onSettings: () => void;
  onUpdate: () => void;
  onArrange: (layout: Layout) => Promise<void>;
  onToggleFolder: (folder: Folder) => void;
  onToggleFavourites: () => void;
  onFoldersChanged: (message: string) => void;
}) {
  const { listing, search, scroll, onSearch } = props;
  const [dialog, setDialog] = useState<Folder | "new" | null>(null);
  const searching = search !== null;
  const { root, ghost, shown, drag, handlers } = useArrange(
    listing ?? { listView: "standard", favouritesCollapsed: false, folders: [], accounts: [] },
    !searching,
    props.onArrange,
  );

  useLayoutEffect(() => {
    document.body.scrollTo(0, scroll.current);
    return () => {
      scroll.current = document.body.scrollTop;
    };
  }, [scroll]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if (event.ctrlKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        onSearch(search ?? "");
        document.querySelector<HTMLInputElement>(".search input")?.focus();
      } else if (event.key === "Escape" && search !== null) {
        onSearch(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [search, onSearch]);

  const viewAt = VIEWS.findIndex((v) => v.view === shown.listView);
  const nextView = VIEWS[(viewAt + 1) % VIEWS.length]!;
  const query = (search ?? "").trim().toLowerCase();
  const found = shown.accounts.filter((c) => `${c.issuer} ${c.label}`.toLowerCase().includes(query));
  const loose = shown.accounts.filter((a) => a.folderId === null);
  /** In the order of the list below: folder by folder, then the rest. */
  const favourites = [...shown.folders.flatMap((f) => shown.accounts.filter((a) => a.folderId === f.id)), ...loose].filter(
    (a) => a.favourite,
  );
  const draggedFolder = drag?.kind === "folder" && shown.folders.find((f) => f.id === drag.id);
  const draggedAccount = drag?.kind === "account" && shown.accounts.find((a) => a.id === drag.id);

  /** `pinned` rows are the copies under Favourites, which stay where they are. */
  const rows = (accounts: Code[], pinned = false) => (
    <ul className="codes">
      {accounts.map((account) => (
        <Row
          key={account.id}
          account={account}
          now={props.now}
          copied={props.copiedId === account.id}
          revealed={props.revealedId === account.id}
          dragged={!pinned && drag?.id === account.id}
          movable={!searching && !pinned}
          pinned={pinned}
          onCopy={() => props.onCopy(account)}
          onReveal={() => props.onReveal(account)}
          onOpen={() => props.onOpen(account)}
        />
      ))}
    </ul>
  );

  return (
    // What a search finds is always listed one short line each, so that more of it is in view.
    <div
      className={`home ${drag ? "dragging" : ""} ${drag?.over ? "into-folder" : ""}`}
      data-view={searching ? "compact" : shown.listView}
    >
      <header className="topbar">
        <AppMark />
        <div className="topbar-actions">
          {!searching && <IconButton icon="search" label="Search (Ctrl+F)" onClick={() => onSearch("")} />}
          <IconButton icon="lock" label="Lock" onClick={props.onLock} />
          <IconButton
            icon="settings"
            label={props.update ? "Settings (update available)" : "Settings"}
            onClick={props.onSettings}
            className={props.update ? "has-news" : ""}
          />
        </div>
      </header>

      <main ref={root} {...handlers}>
        {searching ? (
          <div className="search">
            <Icon name="search" size={18} />
            <input
              aria-label="Search accounts"
              placeholder="Search accounts"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              value={search}
              onChange={(e) => onSearch(e.target.value)}
            />
            <IconButton icon="close" label="Close search" onClick={() => onSearch(null)} />
          </div>
        ) : (
          <div className="hero">
            <div>
              <h1>Authenticator</h1>
              <p className="muted">Your 2FA codes, encrypted on this PC.</p>
            </div>
            <IconButton icon="folderPlus" label="New folder" onClick={() => setDialog("new")} />
            <IconButton
              icon={VIEWS[viewAt]!.icon}
              label={`View: ${VIEWS[viewAt]!.name}. Change to ${nextView.name.toLowerCase()}`}
              onClick={() => props.onView(nextView.view)}
            />
          </div>
        )}

        {searching && rows(found)}
        {searching && shown.accounts.length > 0 && found.length === 0 && (
          <p className="empty muted">No accounts match “{search}”.</p>
        )}

        {!searching && (favourites.length > 0 || shown.folders.length > 0) && (
          <div className="folders">
            {favourites.length > 0 && (
              <FavouritesSection
                count={favourites.length}
                collapsed={shown.favouritesCollapsed}
                onToggle={props.onToggleFavourites}
              >
                {rows(favourites, true)}
              </FavouritesSection>
            )}
            {shown.folders.map((folder) => {
            const inside = shown.accounts.filter((a) => a.folderId === folder.id);
            return (
              <FolderSection
                key={folder.id}
                folder={folder}
                count={inside.length}
                dragged={drag?.id === folder.id}
                over={drag?.over === folder.id}
                onToggle={() => props.onToggleFolder(folder)}
                onEdit={() => setDialog(folder)}
              >
                {inside.length > 0 ? rows(inside) : <p className="drop-hint">Empty. Drag accounts here.</p>}
              </FolderSection>
            );
            })}
          </div>
        )}

        {!searching && (
          <section data-group="">
            {shown.folders.length > 0 && (loose.length > 0 || draggedAccount) ? (
              <h2 className="group-title" data-id="no-folder">
                Not in a folder
              </h2>
            ) : (
              // Without it, nothing would show where the favourites end.
              favourites.length > 0 && (
                <h2 className="group-title" data-id="no-folder">
                  All accounts
                </h2>
              )
            )}
            {loose.length > 0 && rows(loose)}
            {loose.length === 0 && draggedAccount && <p className="drop-hint">Drop here to take it out of its folder.</p>}
          </section>
        )}

        {listing?.accounts.length === 0 && (
          <div className="empty">
            <span className="empty-art">
              <Icon name="shield" size={34} />
            </span>
            <h2>No accounts yet</h2>
            <p className="muted">Open a site's 2FA setup page, then press + to scan its QR code.</p>
          </div>
        )}

        {drag && (draggedAccount || draggedFolder) && (
          <div
            ref={ghost}
            className="ghost"
            aria-hidden="true"
            style={{ translate: `${drag.start.x}px ${drag.start.y}px`, width: drag.width }}
          >
            {draggedAccount && <RowContent account={draggedAccount} now={props.now} copied={false} revealed={props.revealedId === drag.id} />}
            {draggedFolder && (
              <span className="folder-name">
                <FolderLogo folder={draggedFolder} />
                {draggedFolder.name}
              </span>
            )}
          </div>
        )}
      </main>

      {props.update && (
        <button
          className="fab-update"
          aria-label={`Update to version ${props.update.version}`}
          data-tip={`Update to version ${props.update.version}`}
          onClick={props.onUpdate}
        >
          <Icon name="download" size={22} />
        </button>
      )}
      <button className="primary fab" aria-label="Add account" data-tip="Add account" onClick={props.onAdd}>
        <Icon name="plus" size={26} />
      </button>

      {dialog && (
        <FolderDialog
          folder={dialog === "new" ? null : dialog}
          accounts={listing?.accounts ?? []}
          folders={listing?.folders ?? []}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setDialog(null);
            props.onFoldersChanged(message);
          }}
        />
      )}
    </div>
  );
}

const Grip = () => (
  <span className="grip" data-tip="Drag to move, or press Alt+Up or Alt+Down" aria-hidden="true">
    <Icon name="grip" size={16} />
  </span>
);

const MOVE_KEYS = "Alt+ArrowUp Alt+ArrowDown";

function Row(props: {
  account: Code;
  now: number;
  copied: boolean;
  revealed: boolean;
  dragged: boolean;
  movable: boolean;
  /** A copy under Favourites. Reordering does not see it, and the star would say nothing new. */
  pinned: boolean;
  onCopy: () => void;
  onReveal: () => void;
  onOpen: () => void;
}) {
  const { account, copied, movable, pinned } = props;
  const name = nameOf(account);
  const state = props.dragged ? "dragged" : copied ? "copied" : "";
  return (
    <li className={`card ${state}`} data-item={pinned ? undefined : "account"} data-id={pinned ? undefined : account.id}>
      {movable && <Grip />}
      <CodeButton
        className="copy"
        onCopy={props.onCopy}
        onReveal={props.onReveal}
        aria-label={`Copy code for ${name} ${account.issuer && account.label}`}
        aria-keyshortcuts={movable ? `Shift+Enter ${MOVE_KEYS}` : "Shift+Enter"}
      >
        <RowContent account={account} now={props.now} copied={copied} revealed={props.revealed} starred={!pinned && account.favourite} />
      </CodeButton>
      <IconButton icon="chevron" label={`Details for ${name}`} onClick={props.onOpen} className="open" />
    </li>
  );
}

function RowContent(props: { account: Code; now: number; copied: boolean; revealed: boolean; starred?: boolean }) {
  const { account, now, copied } = props;
  return (
    <>
      <ServiceLogo service={nameOf(account)} logo={account.logo} />
      <span className="who">
        <span className="name-line">
          <span className="name">{nameOf(account)}</span>
          {props.starred && (
            <span className="star-mark">
              <Icon name="star" size={12} filled />
            </span>
          )}
        </span>
        {account.issuer && account.label && <span className="label">{account.label}</span>}
        <Digits account={account} revealed={props.revealed} />
      </span>
      <Ring left={secondsLeft(account, now)} period={account.period} done={copied} />
    </>
  );
}

function FolderSection(props: {
  folder: Folder;
  count: number;
  dragged: boolean;
  over: boolean;
  onToggle: () => void;
  onEdit: () => void;
  children: ReactNode;
}) {
  const { folder, count } = props;
  const state = props.dragged ? "dragged" : props.over ? "over" : "";
  return (
    <section
      className={`folder ${state}`}
      data-group={folder.id}
      data-collapsed={folder.collapsed ? "" : undefined}
      aria-label={folder.name}
    >
      <div className="folder-head" data-item="folder" data-id={folder.id}>
        <Grip />
        <button
          className="toggle"
          aria-expanded={!folder.collapsed}
          aria-keyshortcuts={MOVE_KEYS}
          onClick={props.onToggle}
        >
          <Icon name="chevron" size={16} />
          <span className="folder-name">
            <FolderLogo folder={folder} />
            <FolderText name={folder.name} count={count} />
          </span>
          <span className="count" aria-label={accountsIn(count)}>
            {count}
          </span>
        </button>
        <span data-no-drag="">
          <IconButton icon="edit" label={`Edit folder ${folder.name}`} onClick={props.onEdit} />
        </span>
      </div>
      <div className="folder-body" inert={folder.collapsed}>
        <div>{props.children}</div>
      </div>
    </section>
  );
}

/**
 * Looks and folds like a folder, but is not one: it cannot be moved, renamed
 * or dropped on, so it carries none of the attributes reordering reads.
 */
function FavouritesSection(props: { count: number; collapsed: boolean; onToggle: () => void; children: ReactNode }) {
  const { count, collapsed } = props;
  return (
    <section className="folder favourites" data-collapsed={collapsed ? "" : undefined} aria-label="Favourites">
      <div className="folder-head">
        <button className="toggle" aria-expanded={!collapsed} onClick={props.onToggle}>
          <Icon name="chevron" size={16} />
          <span className="folder-name">
            <Icon name="star" filled />
            <FolderText name="Favourites" count={count} />
          </span>
          <span className="count" aria-label={accountsIn(count)}>
            {count}
          </span>
        </button>
      </div>
      <div className="folder-body" inert={collapsed}>
        <div>{props.children}</div>
      </div>
    </section>
  );
}

const accountsIn = (count: number) => (count === 1 ? "1 account" : `${count} accounts`);

/**
 * A folder's name, with how much is in it underneath. The stylesheet shows the
 * line underneath in the standard view, and the number at the end in the others.
 */
const FolderText = ({ name, count }: { name: string; count: number }) => (
  <span className="folder-text">
    {name}
    <small>{accountsIn(count)}</small>
  </span>
);

/** A folder shows a folder icon until the user chooses a logo for it. */
function FolderLogo({ folder }: { folder: Pick<Folder, "name" | "logo"> }) {
  return <ServiceLogo service={folder.name} logo={folder.logo} size="small" fallback={<Icon name="folder" />} />;
}

function FolderDialog(props: {
  /** Null makes a new one. */
  folder: Folder | null;
  accounts: Code[];
  folders: Folder[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { folder } = props;
  const [error, setError] = useState("");
  const [pickingLogo, setPickingLogo] = useState(false);
  /** For a new folder, which has nowhere to save a logo until it is made. */
  const [newLogo, setNewLogo] = useState<Logo | null>(null);
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const matches = (account: Code) => `${account.issuer} ${account.label}`.toLowerCase().includes(wanted);

  async function remove(id: string) {
    try {
      await api.deleteFolder(id);
      props.onDone("Folder deleted. Its accounts are still here.");
    } catch (e) {
      setError(errorText(e));
    }
  }

  // Over the folder's sheet, which stays as it is underneath: what was typed and ticked in it is kept.
  const logoPicker = !pickingLogo ? null : folder ? (
    <LogoPicker
      title={`Logo for ${folder.name}`}
      target={{ kind: "folder", id: folder.id }}
      current={folder.logo}
      automatic={<Icon name="folder" />}
      onClose={() => setPickingLogo(false)}
      onDone={props.onDone}
    />
  ) : (
    <LogoPicker
      title="Logo for the new folder"
      current={newLogo}
      automatic={<Icon name="folder" />}
      onClose={() => setPickingLogo(false)}
      onPick={(logo) => {
        setNewLogo(logo);
        setPickingLogo(false);
      }}
    />
  );

  return (
    <>
    <Modal title={folder ? "Edit folder" : "New folder"} onClose={props.onClose}>
      <SecretForm
        submit={folder ? "Save" : "Create folder"}
        onSubmit={async (read, readAll) => {
          if (folder) {
            await api.renameFolder(folder.id, read("name"));
            return props.onDone("Saved.");
          }
          const chosen = readAll("account");
          await api.createFolder(read("name"), chosen, newLogo);
          if (chosen.length === 0) props.onDone("Folder created. Drag accounts into it.");
          else props.onDone(`Folder created with ${chosen.length === 1 ? "1 account" : `${chosen.length} accounts`}.`);
        }}
      >
        <Field label="Name" name="name" defaultValue={folder?.name} placeholder="Work" autoFocus />
        <div className="logo-row">
          <FolderLogo folder={folder ?? { name: "", logo: newLogo }} />
          <span>
            Logo
            {!folder && <small>{newLogo ? "Chosen by you" : "A folder icon, unless you choose one"}</small>}
          </span>
          <button type="button" onClick={() => setPickingLogo(true)}>
            Change
          </button>
        </div>
        {!folder && props.accounts.length > 0 && (
          <fieldset className="pick-accounts">
            <legend>Accounts to put in it</legend>
            <div className="search in-dialog">
              <Icon name="search" size={18} />
              <input
                type="search"
                aria-label="Search accounts"
                placeholder="Search accounts"
                autoComplete="off"
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                // Enter here would create the folder before anything was ticked.
                onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
              />
            </div>
            <div className="review">
              {props.accounts.map((account) => {
                const from = props.folders.find((f) => f.id === account.folderId);
                const details = [account.issuer && account.label, from && `In ${from.name}`].filter(Boolean);
                return (
                  // Hidden, not removed, so an account ticked before searching stays ticked.
                  <label key={account.id} hidden={!matches(account)}>
                    <input type="checkbox" name="account" value={account.id} />
                    <ServiceLogo service={nameOf(account)} logo={account.logo} size="small" />
                    <span>
                      <b>{nameOf(account)}</b>
                      {details.length > 0 && <small className="muted">{details.join(" · ")}</small>}
                    </span>
                  </label>
                );
              })}
              {!props.accounts.some(matches) && <p className="muted">No accounts match “{query}”.</p>}
            </div>
          </fieldset>
        )}
      </SecretForm>
      {folder && (
        <div className="folder-delete">
          <p className="muted">Deleting a folder keeps the accounts in it.</p>
          <button className="quiet-danger" onClick={() => void remove(folder.id)}>
            Delete folder
          </button>
        </div>
      )}
      <ErrorText text={error} />
    </Modal>
    {logoPicker}
    </>
  );
}
