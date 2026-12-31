import { flushSync } from "react-dom";

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Runs a state change that swaps what is shown, and animates from the one to the other: a page
 * slides over the last one or back off it, and "search" is the search field taking the place of
 * the title on the home page, or giving it back.
 */
export function slide(direction: "forward" | "back" | "search", update: () => void) {
  if (!document.startViewTransition || reducedMotion()) {
    update();
    return;
  }
  document.documentElement.dataset.nav = direction;
  const transition = document.startViewTransition(() => flushSync(update));
  // Rejects when another page change interrupts this one, which is fine.
  transition.ready.catch(() => {});
}
