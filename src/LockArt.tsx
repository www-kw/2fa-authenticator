import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createLockScene, type GatePhase, type LockInput } from "./lockScene";
import { reducedMotion } from "./slide";

export type { GatePhase };

/** What ties the picture to the form under it. */
export interface LockArtLink {
  el: React.RefObject<HTMLDivElement | null>;
  heard: { filled: boolean; taps: number };
  /** Set by the picture while it is on the page: something changed, draw again. */
  wake: () => void;
}

/**
 * The moving picture on the lock screen, and the handlers that make it react to
 * typing. It is told only that a key was pressed and whether the field is empty:
 * what was typed never comes here.
 */
export function useLockArt() {
  const el = useRef<HTMLDivElement>(null);
  const art = useMemo<LockArtLink>(() => ({ el, heard: { filled: false, taps: 0 }, wake: () => {} }), []);

  const hear = useCallback(
    (filled: boolean, tapped: boolean) => {
      art.heard.filled = filled;
      if (tapped) art.heard.taps++;
      // The glow behind the picture is the stylesheet's.
      if (el.current) el.current.dataset.filled = String(filled);
      art.wake();
    },
    [art],
  );

  const onInput = useCallback(
    (event: FormEvent) => {
      const field = event.target;
      if (field instanceof HTMLInputElement && field.type === "password") hear(field.value !== "", true);
    },
    [hear],
  );
  /** For when the fields are emptied without an event to say so. */
  const empty = useCallback(() => hear(false, false), [hear]);

  return { art, onInput, empty };
}

/** No slower than this many pictures a second is assumed, so that a pause is not a jump. */
const SLOWEST_FRAME = 0.05;

export function LockArt({ art, phase }: { art: LockArtLink; phase: GatePhase }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [plain, setPlain] = useState(false);
  const now = useRef(phase);
  now.current = phase;

  useEffect(() => {
    const scene = canvas.current && createLockScene(canvas.current);
    if (!scene) return setPlain(true);
    const read = (): LockInput => ({ ...art.heard, phase: now.current });
    // Nothing moves while the window is out of sight or another one is being used.
    const watched = () => document.visibilityState === "visible" && document.hasFocus();
    let frame = 0;
    let last = 0;

    const tick = (time: number) => {
      frame = 0;
      scene.step(last ? Math.min(SLOWEST_FRAME, (time - last) / 1000) : 1 / 60, read());
      scene.draw();
      last = time;
      if (watched()) frame = requestAnimationFrame(tick);
      else last = 0;
    };
    const wake = () => {
      if (reducedMotion()) {
        scene.settle(read());
        scene.draw();
      } else if (!frame) {
        frame = requestAnimationFrame(tick);
      }
    };
    const lost = (event: Event) => {
      event.preventDefault();
      setPlain(true);
    };

    art.wake = wake;
    scene.settle(read());
    scene.draw();
    wake();
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    canvas.current?.addEventListener("webglcontextlost", lost);
    const el = canvas.current;
    return () => {
      art.wake = () => {};
      cancelAnimationFrame(frame);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
      el?.removeEventListener("webglcontextlost", lost);
      scene.dispose();
    };
  }, [art]);

  // The loop reads the phase by itself, but a still picture has to be drawn again.
  useEffect(() => art.wake(), [art, phase]);

  return (
    <div className="lock-art" ref={art.el} data-phase={phase} aria-hidden="true">
      <canvas ref={canvas} hidden={plain} />
      {plain && (
        <svg viewBox="0 0 64 64" fill="none" strokeLinecap="round">
          <circle className="rim" cx="32" cy="34" r="25" strokeWidth={3} />
          <circle className="face" cx="32" cy="34" r="20.500" />
          <path className="marks" d="M32 16v4M50 34h-4M32 52v-4M14 34h4M44.700 21.300l-2.500 2.500M44.700 46.700l-2.500-2.500M19.300 46.700l2.500-2.500M19.300 21.300l2.500 2.500" strokeWidth={1.600} />
          <circle className="knob" cx="32" cy="34" r="8.500" />
          <path className="marks" d="M32 28v4" strokeWidth={2} />
          <path className="mark" d="M29 3.500h6L32 8.500Z" />
        </svg>
      )}
    </div>
  );
}
