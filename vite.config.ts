import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: "localhost", watch: { ignored: ["**/src-tauri/**"] } },
  // The content security policy allows no inline assets.
  build: { target: "es2022", assetsInlineLimit: 0, modulePreload: { polyfill: false } },
});
