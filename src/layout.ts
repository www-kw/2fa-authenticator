import type { Layout, Listing } from "./api";

/** Accounts outside any folder come last, as they do on screen. */
function tidy({ folders, accounts }: Layout): Layout {
  const groups = [...folders, null].map((id) => accounts.filter((a) => a.folderId === id));
  return { folders, accounts: groups.flat() };
}

export const layoutOf = ({ folders, accounts }: Listing) =>
  tidy({ folders: folders.map((f) => f.id), accounts: accounts.map(({ id, folderId }) => ({ id, folderId })) });

export const sameLayout = (a: Layout, b: Layout) => JSON.stringify(a) === JSON.stringify(b);

/** Moves an account to `index` among the other accounts of a folder. */
export function placeAccount(layout: Layout, id: string, folderId: string | null, index: number): Layout {
  const others = layout.accounts.filter((a) => a.id !== id);
  const group = others.filter((a) => a.folderId === folderId);
  group.splice(index, 0, { id, folderId });
  return tidy({ ...layout, accounts: [...others.filter((a) => a.folderId !== folderId), ...group] });
}

export function placeFolder(layout: Layout, id: string, index: number): Layout {
  const folders = layout.folders.filter((f) => f !== id);
  folders.splice(index, 0, id);
  return tidy({ ...layout, folders });
}

/** The listing in another order. An outdated layout is ignored. */
export function applyLayout(listing: Listing, layout: Layout | null): Listing {
  if (!layout) return listing;
  const folders = layout.folders.flatMap((id) => listing.folders.find((f) => f.id === id) ?? []);
  const accounts = layout.accounts.flatMap(({ id, folderId }) => {
    const account = listing.accounts.find((a) => a.id === id);
    return account ? { ...account, folderId } : [];
  });
  const complete = folders.length === listing.folders.length && accounts.length === listing.accounts.length;
  return complete ? { ...listing, folders, accounts } : listing;
}
