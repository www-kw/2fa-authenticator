/**
 * The app's own tooltips, in place of the ones Windows draws for a `title`.
 *
 * Anything with a `data-tip` gets one: a small label that appears after the pointer has rested on
 * it, or at once when the Tab key brings the keyboard to it. There is a single label on the page,
 * moved to whatever it describes. It is shown as a popover, which puts it above open sheets too.
 *
 * A tip repeats or adds to what the control is called. Controls keep their `aria-label`, so
 * screen readers do not depend on it.
 */

/** How long the pointer rests before a tip shows. */
const REST_MS = 450;
/** Moving on to the next control this soon after a tip shows the next one without the rest. */
const WARM_MS = 350;
/** Between the control and its tip, and between the tip and the window's edges. */
const GAP_PX = 7;
const EDGE_PX = 6;

let tip: HTMLDivElement | null = null;
/** What the pointer or keyboard is on, whether or not its tip is up yet. */
let anchor: HTMLElement | null = null;
let shown = false;
let resting = 0;
let watching = 0;
let hiddenAt = 0;
/** The control that was just pressed. Its tip stays away until the pointer has left it. */
let spent: HTMLElement | null = null;

function describedBy(node: EventTarget | null) {
  return node instanceof Element ? node.closest<HTMLElement>("[data-tip]") : null;
}

function place(label: HTMLElement, over: HTMLElement) {
  const box = over.getBoundingClientRect();
  const width = label.offsetWidth;
  const height = label.offsetHeight;
  const below = box.bottom + GAP_PX;
  const fitsBelow = below + height <= innerHeight - EDGE_PX;
  const top = fitsBelow ? below : box.top - GAP_PX - height;
  const left = Math.min(Math.max(box.left + box.width / 2 - width / 2, EDGE_PX), innerWidth - width - EDGE_PX);
  label.dataset.side = fitsBelow ? "below" : "above";
  label.style.left = `${Math.round(left)}px`;
  label.style.top = `${Math.round(Math.max(top, EDGE_PX))}px`;
}

function show() {
  const over = anchor;
  const text = over?.dataset.tip;
  if (!over || !text || !over.isConnected) return;
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "tip";
    tip.setAttribute("role", "tooltip");
    tip.popover = "manual";
    document.body.append(tip);
  }
  tip.textContent = text;
  // Shown again, so that it is on top of a sheet opened since, and so that it fades in afresh.
  if (tip.matches(":popover-open")) tip.hidePopover();
  tip.showPopover();
  place(tip, over);
  shown = true;
  // What it describes can go away, or change its words, without the pointer moving.
  clearInterval(watching);
  watching = window.setInterval(() => {
    if (!over.isConnected || over.dataset.tip !== text) hide();
  }, 200);
}

function hide() {
  clearTimeout(resting);
  clearInterval(watching);
  anchor = null;
  if (!shown) return;
  shown = false;
  hiddenAt = performance.now();
  if (tip?.matches(":popover-open")) tip.hidePopover();
}

function point(over: HTMLElement | null, wait: number) {
  if (over === anchor) return;
  const warm = shown || performance.now() - hiddenAt < WARM_MS;
  hide();
  if (!over) return;
  anchor = over;
  resting = window.setTimeout(show, warm ? 0 : wait);
}

/** Call once. Everything with a `data-tip` then has a tooltip. */
export function showTooltips() {
  document.addEventListener("pointerover", (event) => {
    // A finger has nothing to rest on a control, and a pressed button is busy with something else.
    if (event.pointerType === "touch" || event.buttons !== 0) return;
    const over = describedBy(event.target);
    if (over && over === spent) return;
    spent = null;
    point(over, REST_MS);
  });
  document.documentElement.addEventListener("pointerleave", hide);
  document.addEventListener("focusin", (event) => {
    // Only for the keyboard. A click also focuses, and its tip would cover what was just pressed.
    const keyboard = event.target instanceof Element && event.target.matches(":focus-visible");
    if (keyboard) point(describedBy(event.target), 0);
  });
  document.addEventListener("focusout", hide);
  for (const name of ["pointerdown", "keydown"] as const) {
    document.addEventListener(
      name,
      (event) => {
        spent = describedBy(event.target) ?? anchor;
        hide();
      },
      true,
    );
  }
  // Capturing, as a list that scrolls inside the page does not pass its scrolling on.
  for (const name of ["wheel", "scroll"] as const) document.addEventListener(name, hide, true);
  window.addEventListener("blur", hide);
}
