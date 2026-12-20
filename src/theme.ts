import { reducedMotion } from "./slide";

export type Theme = "system" | "light" | "dark";

/**
 * Makes the page use a theme: "system" means no theme of its own, so that the
 * stylesheet follows Windows. The Rust side changes the title bar to match.
 */
export function showTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
}

/** As `showTheme`, with a fade from the old colors to the new. */
export function fadeToTheme(theme: Theme) {
  if (!document.startViewTransition || reducedMotion()) return showTheme(theme);
  document.documentElement.dataset.nav = "theme";
  document.startViewTransition(() => showTheme(theme)).ready.catch(() => {});
}
