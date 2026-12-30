import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { Layout, Listing } from "./api";
import { applyLayout, layoutOf, placeAccount, placeFolder, sameLayout } from "./layout";
import { reducedMotion } from "./slide";

/**
 * Reordering by drag or with Alt+Up and Alt+Down.
 *
 * This does not use the browser's own drag and drop: Windows shows that preview
 * in a window of its own, which screen capture protection would not cover.
 *
 * It reads the page through these attributes inside `root`:
 * - data-item="account" or "folder" with data-id: something that can be moved
 * - data-id alone: something that only makes room
 * - data-group: a folder's id, or empty for accounts outside folders
 * - data-collapsed: a group that shows no accounts, so drops go to its end
 * - data-no-drag: a control that never starts a drag
 */

interface Point {
  x: number;
  y: number;
}

export interface Drag {
  kind: "account" | "folder";
  id: string;
  /** Where the preview starts. After that it is moved directly. */
  start: Point;
  width: number;
  /** The collapsed folder under the pointer. */
  over: string | null;
}

const START_AFTER_PX = 6;
const SCROLL_ZONE_PX = 80;
const SCROLL_STEP_PX = 11;

export function useArrange(listing: Listing, enabled: boolean, onArrange: (layout: Layout) => Promise<void>) {
  const root = useRef<HTMLElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  /** The order while dragging, and until the saved order has been read back. */
  const [draft, setDraft] = useState<Layout | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  const shown = applyLayout(listing, draft);
  const layout = layoutOf(shown);
  /** What is on the page now, for handlers that outlive a render. */
  const onPage = useRef({ layout, saved: layout });
  const saving = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  const justDragged = useRef(false);
  const before = useRef<Map<string, Point> | null>(null);
  const refocus = useRef<string | null>(null);

  useEffect(() => () => stop.current?.(), []);

  function positions() {
    const origin = root.current!.getBoundingClientRect();
    const items = root.current!.querySelectorAll<HTMLElement>("[data-id]");
    return new Map(
      [...items].map((el) => {
        const { left, top } = el.getBoundingClientRect();
        return [el.dataset.id!, { x: left - origin.left, y: top - origin.top }] as const;
      }),
    );
  }

  // After the order changes, slide everything from where it was.
  useLayoutEffect(() => {
    onPage.current = { layout, saved: layoutOf(listing) };
    const from = before.current;
    before.current = null;
    if (!from || !root.current) return;
    for (const el of root.current.querySelectorAll<HTMLElement>("[data-id]")) {
      if (el.dataset.id === refocus.current) {
        el.querySelector("button")?.focus();
        refocus.current = null;
      }
      const was = from.get(el.dataset.id!);
      if (!was || reducedMotion() || el.dataset.id === drag?.id) continue;
      el.getAnimations().forEach((a) => a.id === "move" && a.cancel());
      const [x, y] = [was.x - el.offsetLeft, was.y - el.offsetTop];
      if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
      el.animate([{ translate: `${x}px ${y}px` }, { translate: "0 0" }], {
        id: "move",
        duration: 190,
        easing: "cubic-bezier(0.2, 0.8, 0.3, 1)",
      });
    }
  });

  async function commit(next: Layout) {
    if (sameLayout(next, onPage.current.saved)) {
      setDraft(null);
      return;
    }
    setDraft(next);
    saving.current = true;
    await onArrange(next);
    saving.current = false;
    setDraft(null);
  }

  /** Where the item would land with the pointer here. */
  function aim(kind: Drag["kind"], id: string, pointer: Point): { layout: Layout; over: string | null } {
    const box = root.current!;
    const now = onPage.current.layout;
    const origin = box.getBoundingClientRect();
    const [x, y] = [pointer.x - origin.left, pointer.y - origin.top];
    const others = (within: HTMLElement) =>
      [...within.querySelectorAll<HTMLElement>(`[data-item="${kind}"]`)].filter((el) => el.dataset.id !== id);
    // Offsets, unlike rectangles, ignore the sliding that is still going on.
    const middle = (el: HTMLElement) => el.offsetTop + el.offsetHeight / 2;

    const acrossPage = (el: HTMLElement) => el.offsetWidth > box.offsetWidth / 2;
    if (kind === "folder") {
      const from = now.folders.indexOf(id);
      const passed = others(box).filter((el, i) => {
        // One above another, touching another folder's header is enough to trade places with it.
        if (acrossPage(el)) return y > el.offsetTop + (i < from ? el.offsetHeight : 0);
        // Side by side, as tiles, take the place of whatever tile the pointer is on.
        if (y > el.offsetTop + el.offsetHeight) return true;
        if (y < el.offsetTop) return false;
        return x > el.offsetLeft + (i < from ? el.offsetWidth : 0);
      });
      return { layout: placeFolder(now, id, passed.length), over: null };
    }
    const groups = [...box.querySelectorAll<HTMLElement>("[data-group]")];
    // The last one that starts above the pointer, and to its left if it is one of two side by side.
    const group = groups.findLast((g) => g.offsetTop <= y && (acrossPage(g) || g.offsetLeft <= x)) ?? groups[0];
    if (!group) return { layout: now, over: null };
    const folderId = group.dataset.group || null;
    if (group.dataset.collapsed !== undefined) return { layout: now, over: folderId };
    const ids = now.accounts.filter((a) => a.folderId === folderId).map((a) => a.id);
    const from = ids.includes(id) ? ids.indexOf(id) : Infinity;
    const passed = others(group).filter((el, i) => {
      if (y > el.offsetTop + el.offsetHeight) return true;
      if (y < el.offsetTop) return false;
      const oneColumn = el.offsetWidth > group.offsetWidth / 2;
      if (oneColumn) return y > middle(el);
      // Side by side, take the place of whatever card the pointer is on.
      return x > el.offsetLeft + (i < from ? el.offsetWidth : 0);
    });
    return { layout: placeAccount(now, id, folderId, passed.length), over: null };
  }

  function onPointerDown(event: ReactPointerEvent) {
    justDragged.current = false;
    const target = event.target as Element;
    const el = target.closest<HTMLElement>("[data-item]");
    if (!enabled || !el || stop.current || saving.current || event.button !== 0 || !event.isPrimary) return;
    // Touching anywhere else on a row scrolls the list.
    if (event.pointerType === "touch" && !target.closest(".grip")) return;
    if (target.closest("[data-no-drag]")) return;

    const kind = el.dataset.item as Drag["kind"];
    const id = el.dataset.id!;
    const down = { x: event.clientX, y: event.clientY };
    let pointer = down;
    let grab: Point | null = null;
    let over: string | null = null;
    let frame = 0;
    const corner = () => ({ x: pointer.x - grab!.x, y: pointer.y - grab!.y });

    const tick = () => {
      frame = requestAnimationFrame(tick);
      // Only towards where it is being dragged, as a row can start near an edge.
      // The list scrolls inside the body, which starts under the window's frame.
      const top = document.body.getBoundingClientRect().top;
      if (pointer.y < Math.min(top + SCROLL_ZONE_PX, down.y)) document.body.scrollBy(0, -SCROLL_STEP_PX);
      if (pointer.y > Math.max(window.innerHeight - SCROLL_ZONE_PX, down.y)) document.body.scrollBy(0, SCROLL_STEP_PX);
      const { x, y } = corner();
      if (ghost.current) ghost.current.style.translate = `${x}px ${y}px`;

      const next = aim(kind, id, pointer);
      if (next.over !== over) {
        over = next.over;
        setDrag((now) => now && { ...now, over: next.over });
      }
      if (!sameLayout(next.layout, onPage.current.layout)) {
        before.current = positions();
        setDraft(next.layout);
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      pointer = { x: e.clientX, y: e.clientY };
      if (grab || Math.hypot(pointer.x - down.x, pointer.y - down.y) < START_AFTER_PX) return;
      const rect = el.getBoundingClientRect();
      grab = { x: down.x - rect.left, y: down.y - rect.top };
      justDragged.current = true;
      // The row may be moved in the page, so the list itself holds the pointer.
      root.current!.setPointerCapture(e.pointerId);
      setDrag({ kind, id, start: corner(), width: rect.width, over: null });
      frame = requestAnimationFrame(tick);
    };

    const end = (drop: boolean) => {
      release();
      if (!grab) return;
      // The click that ends a drag comes right away, or not at all if the row moved.
      setTimeout(() => (justDragged.current = false));
      const target = aim(kind, id, pointer);
      const origin = root.current!.getBoundingClientRect();
      const { x, y } = corner();
      before.current = positions().set(id, { x: x - origin.left, y: y - origin.top });
      setDrag(null);
      if (!drop) setDraft(null);
      else void commit(target.over ? placeAccount(target.layout, id, target.over, Infinity) : target.layout);
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      pointer = { x: e.clientX, y: e.clientY };
      end(true);
    };
    const cancel = () => end(false);
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    const release = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKey, true);
      stop.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKey, true);
    stop.current = release;
  }

  /** Letting go after a drag must not also copy a code. */
  function onClickCapture(event: MouseEvent) {
    if (!justDragged.current) return;
    justDragged.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  function onKeyDown(event: KeyboardEvent) {
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    const el = (event.target as Element).closest<HTMLElement>("[data-item]");
    if (!step || !event.altKey || !el || !enabled) return;
    event.preventDefault();
    if (saving.current || stop.current) return;
    const id = el.dataset.id!;
    const next = el.dataset.item === "folder" ? stepFolder(id, step) : stepAccount(id, step);
    if (!next) return;
    before.current = positions();
    refocus.current = id;
    void commit(next);
  }

  function stepFolder(id: string, step: number) {
    const to = layout.folders.indexOf(id) + step;
    return to >= 0 && to < layout.folders.length ? placeFolder(layout, id, to) : null;
  }

  /** At the edge of a folder, goes on into the next one that is open. */
  function stepAccount(id: string, step: number) {
    const { folderId } = layout.accounts.find((a) => a.id === id)!;
    const group = layout.accounts.filter((a) => a.folderId === folderId);
    const to = group.findIndex((a) => a.id === id) + step;
    if (to >= 0 && to < group.length) return placeAccount(layout, id, folderId, to);
    const open = [...shown.folders.filter((f) => !f.collapsed).map((f) => f.id), null];
    const nextGroup = open[open.indexOf(folderId) + step];
    return nextGroup === undefined ? null : placeAccount(layout, id, nextGroup, step > 0 ? 0 : Infinity);
  }

  return { root, ghost, shown, drag, handlers: { onPointerDown, onClickCapture, onKeyDown } };
}
