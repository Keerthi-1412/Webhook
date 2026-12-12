import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Send API calls to the local API server during dev.
    proxy: {
      "/api": "http://localhost:8787",
      "/in": "http://localhost:8787",
      "/healthz": "http://localhost:8787",
    },
  },
  build: {
    outDir: "dist",
  },
});
