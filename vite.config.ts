import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5174,
    proxy: {
      "/api": { target: "http://127.0.0.1:3000", changeOrigin: false, timeout: 0, proxyTimeout: 0 },
      "/health": { target: "http://127.0.0.1:3000", changeOrigin: false },
    },
  },
});
