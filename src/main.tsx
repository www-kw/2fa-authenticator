import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { App } from "./App";
import { Frame } from "./Frame";
import { scrollPageWithKeys } from "./pageKeys";
import "./styles.css";
import { showTheme } from "./theme";
import { showTooltips } from "./tooltip";

// The page was told its theme before it drew anything, so this changes nothing that can be seen.
// It is here for a page loaded again after the theme was changed.
api.getTheme().then(showTheme, () => {});

// No "Reload", "Save as" or "Inspect" menu, but keep cut/copy/paste in text fields.
window.addEventListener("contextmenu", (e) => {
  if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault();
});

scrollPageWithKeys();
showTooltips();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Frame />
    <App />
  </StrictMode>,
);
