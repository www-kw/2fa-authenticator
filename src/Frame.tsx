import { useEffect, useRef } from "react";
import { api } from "./api";
import { Icon } from "./icons";

/**
 * The window's own frame, in place of the one Windows draws: the app's name,
 * and buttons to minimize and close. Pressing anywhere else on it moves the window.
 *
 * It answers to where the pointer is, not to which element was pressed. While a
 * sheet is open the page behind it takes no presses at all, the frame included,
 * but a press is still reported with its position. So the window can always be
 * moved, minimized and closed.
 */
export function Frame() {
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    const controls = () => [...(bar.current?.querySelectorAll<HTMLElement>("[data-window]") ?? [])];
    const controlAt = (event: MouseEvent) =>
      controls().find((el) => {
        const box = el.getBoundingClientRect();
        return event.clientX >= box.left && event.clientX < box.right && event.clientY >= box.top && event.clientY < box.bottom;
      })?.dataset.window;
    /** Lights the control under the pointer. The page cannot do it with :hover while a sheet is open. */
    const light = (name?: string) => controls().forEach((el) => el.toggleAttribute("data-over", el.dataset.window === name));
    const onFrame = (event: MouseEvent) =>
      event.button === 0 && !!bar.current && event.clientY < bar.current.getBoundingClientRect().bottom;
    /** The control the button went down on. It acts when the button comes up on it again. */
    let pressed: string | undefined;
    const act = (control: string) => void (control === "close" ? api.windowClose() : api.windowMinimize()).catch(() => {});
    /** A click that no mouse made comes from a screen reader, and the mouse's own are handled below. */
    const click = (event: MouseEvent) => {
      const control = event.detail === 0 && event.target instanceof Element ? event.target.closest<HTMLElement>("[data-window]") : null;
      if (control?.dataset.window) act(control.dataset.window);
    };

    const down = (event: MouseEvent) => {
      pressed = undefined;
      if (!onFrame(event)) return;
      pressed = controlAt(event);
      if (!pressed) void api.windowDrag().catch(() => {});
    };
    const up = (event: MouseEvent) => {
      const control = onFrame(event) ? controlAt(event) : undefined;
      if (control && control === pressed) act(control);
      pressed = undefined;
    };
    const move = (event: MouseEvent) => light(controlAt(event));
    const leave = () => light();
    const frame = bar.current;
    frame?.addEventListener("click", click);
    document.addEventListener("mousedown", down, true);
    document.addEventListener("mouseup", up, true);
    document.addEventListener("mousemove", move, true);
    document.documentElement.addEventListener("mouseleave", leave);
    window.addEventListener("blur", leave);
    return () => {
      frame?.removeEventListener("click", click);
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("mouseup", up, true);
      document.removeEventListener("mousemove", move, true);
      document.documentElement.removeEventListener("mouseleave", leave);
      window.removeEventListener("blur", leave);
    };
  }, []);

  // Like the buttons Windows draws, these are not stops for the Tab key. Alt+F4 closes the window.
  return (
    <header className="frame" ref={bar}>
      <span className="frame-title">
        <Icon name="shield" size={15} />
        2FA Authenticator
      </span>
      <span className="frame-controls">
        <button type="button" tabIndex={-1} data-window="minimize" aria-label="Minimize window" data-tip="Minimize">
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0.500 5h9" />
          </svg>
        </button>
        <button type="button" tabIndex={-1} data-window="close" aria-label="Close window" data-tip="Close">
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0.700 0.700l8.600 8.600M9.300 0.700l-8.600 8.600" />
          </svg>
        </button>
      </span>
    </header>
  );
}
