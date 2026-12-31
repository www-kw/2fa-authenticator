import { useEffect, useRef, type ButtonHTMLAttributes } from "react";
import type { Code } from "./api";
import { spaced } from "./format";

/** Long enough to tell one click from two, short enough not to feel slow. */
const SECOND_CLICK_MS = 250;

type Props = { onCopy: () => void; onReveal: () => void } & ButtonHTMLAttributes<HTMLButtonElement>;

/** One click copies, and a double click shows or hides the code without copying it. */
export function CodeButton({ onCopy, onReveal, ...button }: Props) {
  const waiting = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(waiting.current), []);

  return (
    <button
      data-tip="Click to copy, double-click to show"
      aria-description="Click to copy, double-click to show"
      {...button}
      onClick={(event) => {
        // 0 is the keyboard, which has no double click to wait for.
        if (event.detail === 0) onCopy();
        else if (event.detail === 1) waiting.current = window.setTimeout(onCopy, SECOND_CLICK_MS);
      }}
      onDoubleClick={() => {
        clearTimeout(waiting.current);
        onReveal();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !event.shiftKey) return;
        event.preventDefault();
        onReveal();
      }}
    />
  );
}

/** The code, or as many asterisks. */
export function Digits({ account, revealed }: { account: Code; revealed: boolean }) {
  if (revealed) return <span className="digits">{spaced(account.code)}</span>;
  return <span className="digits masked">{spaced("*".repeat(account.code.length))}</span>;
}
