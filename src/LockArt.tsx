import { useCallback, useRef, type FormEvent } from "react";
import { reducedMotion } from "./slide";

/** What the form under the picture is doing. */
export type GatePhase = "idle" | "busy" | "failed";

/**
 * The moving picture on the lock screen, and the handler that makes it react to
 * typing. It is told only that a key was pressed and whether the field is empty:
 * what was typed never comes here.
 */
export function useLockArt() {
  const art = useRef<HTMLDivElement>(null);
  const drain = useRef(0);

  const onInput = useCallback((event: FormEvent) => {
    const el = art.current;
    const field = event.target;
    if (!el || !(field instanceof HTMLInputElement) || field.type !== "password") return;
    el.dataset.filled = String(field.value !== "");
    // Charges at once, then the stylesheet lets it drain slowly.
    el.style.transitionDuration = "0.08s";
    el.style.setProperty("--energy", "1");
    clearTimeout(drain.current);
    drain.current = window.setTimeout(() => {
      el.style.transitionDuration = "";
      el.style.setProperty("--energy", "0");
    }, 130);
    if (reducedMotion()) return;
    const ripple = document.createElement("span");
    ripple.className = "ripple";
    el.append(ripple);
    const done = () => ripple.remove();
    ripple
      .animate(
        [
          { scale: 0.6, opacity: 0.85 },
          { scale: 1.55, opacity: 0 },
        ],
        { duration: 640, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
      )
      .finished.then(done, done);
  }, []);

  return { art, onInput };
}

export function LockArt({ art, phase }: { art: React.RefObject<HTMLDivElement | null>; phase: GatePhase }) {
  return (
    <div className="lock-art" ref={art} data-phase={phase} aria-hidden="true">
      <span className="halo" />
      <svg className="dashes" viewBox="0 0 156 156">
        <circle cx="78" cy="78" r="75" />
      </svg>
      <span className="arc" />
      <span className="spark">
        <i />
      </span>
      <span className="core">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round">
          <path d="M12 2.500 19.500 5.200v6.300c0 4.800-3 8-7.500 10-4.500-2-7.500-5.200-7.500-10V5.200Z" />
          <path d="M10.300 11V9.700a1.700 1.700 0 0 1 3.400 0V11" />
          <rect className="body" x="8.900" y="11" width="6.200" height="4.600" rx="1.100" fill="currentColor" />
        </svg>
      </span>
    </div>
  );
}
