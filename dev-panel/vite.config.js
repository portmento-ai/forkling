import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiPort = process.env.DEV_PANEL_API_PORT ?? "3002";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 3001,
    strictPort: true,
    proxy: {
      "/api": `http://127.0.0.1:${apiPort}`,
    },
  },
});
