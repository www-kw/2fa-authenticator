// The page of the see-through windows that cover the screen while the user selects an
// area of it, as in a screen capture tool. It draws the box and tells the Rust side where
// it is, in this page's own units. It is given nothing and can ask for nothing else: the
// picture of the screen is taken in Rust, after these windows are gone.
import { invoke } from "@tauri-apps/api/core";
import "./pick.css";

const box = document.getElementById("box") as HTMLElement;
const shade = document.getElementById("shade") as HTMLElement;
/** A smaller box is a slip of the hand, and the user goes on. */
const SMALLEST_SIDE = 16;

let from: { x: number; y: number } | null = null;
let done = false;

function boxTo(x: number, y: number) {
  if (!from) return null;
  const area = { x: Math.min(from.x, x), y: Math.min(from.y, y), width: Math.abs(x - from.x), height: Math.abs(y - from.y) };
  box.style.left = `${area.x}px`;
  box.style.top = `${area.y}px`;
  box.style.width = `${area.width}px`;
  box.style.height = `${area.height}px`;
  return area;
}

function drawing(on: boolean) {
  box.hidden = !on;
  shade.hidden = on;
  document.body.classList.toggle("drawing", on);
}

function giveUp() {
  if (done) return;
  done = true;
  void invoke("area_cancelled").catch(() => {});
}

addEventListener("pointerdown", (event) => {
  if (done || event.button !== 0) return;
  from = { x: event.clientX, y: event.clientY };
  document.body.setPointerCapture(event.pointerId);
  boxTo(event.clientX, event.clientY);
  drawing(true);
});

addEventListener("pointermove", (event) => {
  boxTo(event.clientX, event.clientY);
});

addEventListener("pointerup", (event) => {
  const area = boxTo(event.clientX, event.clientY);
  from = null;
  if (done || !area) return;
  if (area.width < SMALLEST_SIDE || area.height < SMALLEST_SIDE) {
    drawing(false);
    return;
  }
  done = true;
  void invoke("area_picked", area).catch(() => {});
});

addEventListener("pointercancel", () => {
  from = null;
  drawing(false);
});

addEventListener("keydown", (event) => {
  if (event.key === "Escape") giveUp();
});

addEventListener("contextmenu", (event) => {
  event.preventDefault();
  giveUp();
});
