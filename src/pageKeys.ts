/**
 * Scrolling the page with the keyboard.
 *
 * The page scrolls inside the body, under the window's frame, and shows no scroll bar. WebView2
 * sends the scrolling keys to whatever the focused element sits in, and with nothing focused, or
 * with the keyboard on something fixed to the window such as the add button, that is the window
 * itself, which never scrolls. So these keys scroll the body from here, wherever the keyboard is.
 */

const LINE_PX = 40;
/** A page keeps a little of what was in view, as browsers do. */
const PAGE_SHARE = 0.875;

/** How far a key moves the page: a number of pixels, or an end of the page. */
function step(event: KeyboardEvent, target: Element | null): number | "top" | "bottom" | null {
  const page = Math.round(document.body.clientHeight * PAGE_SHARE);
  switch (event.key) {
    case "ArrowDown":
      return LINE_PX;
    case "ArrowUp":
      return -LINE_PX;
    case "PageDown":
      return page;
    case "PageUp":
      return -page;
    case "Home":
      return "top";
    case "End":
      return "bottom";
    case " ":
      // On a control the space bar presses it.
      if (target?.closest("button, a, summary, label, [role=button]")) return null;
      return event.shiftKey ? -page : page;
    default:
      return null;
  }
}

/** Whether the keys belong to what has the keyboard: a field, or a list that scrolls by itself. */
function keepsKeys(target: Element | null) {
  if (!target) return false;
  if (target.closest("input, textarea, select, [contenteditable]")) return true;
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return true;
  }
  return false;
}

function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
  // A sheet holds the page still and scrolls by itself.
  if (document.querySelector("dialog[open]")) return;
  const target = event.target instanceof Element ? event.target : null;
  if (keepsKeys(target)) return;
  const by = step(event, target);
  if (by === null) return;
  event.preventDefault();
  const body = document.body;
  const top = by === "top" ? 0 : by === "bottom" ? body.scrollHeight : body.scrollTop + by;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // A held key repeats faster than a glide ends, so those steps go at once.
  body.scrollTo({ top, behavior: still || event.repeat ? "instant" : "smooth" });
}

/** Call once. The keys that scroll a page then scroll this one. */
export function scrollPageWithKeys() {
  window.addEventListener("keydown", onKey);
}
