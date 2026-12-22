import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Relative paths, so the site works under https://<user>.github.io/<repo>/ without knowing the repo name.
export default defineConfig({
  base: "./",
  build: { chunkSizeWarningLimit: 1100 },   // MapLibre is its own lazily loaded chunk (~250 kB gzipped)
  plugins: [react()],
});
