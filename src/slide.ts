import { flushSync } from "react-dom";

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Runs a state change that swaps pages, and slides between the two. */
export function slide(direction: "forward" | "back", update: () => void) {
  if (!document.startViewTransition || reducedMotion()) {
    update();
    return;
  }
  document.documentElement.dataset.nav = direction;
  const transition = document.startViewTransition(() => flushSync(update));
  // Rejects when another page change interrupts this one, which is fine.
  transition.ready.catch(() => {});
}
