import type { Code } from "./api";

export const nameOf = (a: { issuer: string; label: string }) => a.issuer || a.label;

export const secondsLeft = (a: Code, now: number) => Math.max(0, Math.min(a.period, a.expiresAt - now));

/** "123456" becomes "123 456". */
export function spaced(code: string) {
  const middle = Math.ceil(code.length / 2);
  return `${code.slice(0, middle)} ${code.slice(middle)}`;
}
