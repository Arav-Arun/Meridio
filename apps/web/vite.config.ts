import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Phones only allow encryption and cameras on secure pages, so testing on one needs HTTPS.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === "phone" ? [basicSsl()] : [])],
  server: {
    port: 5180,
    strictPort: true,
    host: mode === "phone",
    proxy: { "/api": { target: "http://localhost:8788", rewrite: (path) => path.replace(/^\/api/, "") } },
  },
}));
