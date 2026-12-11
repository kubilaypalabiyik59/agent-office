import { defineConfig } from "vite";

// Dev server proxies API + WebSocket to the backend so the browser code can
// use same-origin relative URLs in dev and prod alike.
export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8787",
      "/ws": { target: "http://127.0.0.1:8787", ws: true },
    },
  },
  build: { outDir: "dist", emptyOutDir: true },
});