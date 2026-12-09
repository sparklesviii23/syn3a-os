import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // GitHub Pages serves the site under /<repository>/ ; set VITE_BASE=/syn3a-os/ for that build
  base: process.env.VITE_BASE ?? "/",
  plugins: [react()],
  worker: { format: "es" },
  server: { port: 5173, fs: { allow: ["../.."] } },
  optimizeDeps: { exclude: ["highs"] },
});
