import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // The address and not the name "localhost", which can mean the IPv6 one first, and some PCs refuse that.
  server: { port: 1420, strictPort: true, host: "127.0.0.1", watch: { ignored: ["**/src-tauri/**"] } },
  // The content security policy allows no inline assets.
  // Two pages: the app, and the see-through one for selecting an area of the screen.
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rollupOptions: { input: { main: "index.html", pick: "pick.html" } },
  },
});
