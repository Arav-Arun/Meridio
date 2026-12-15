import tailwind from "@tailwindcss/vite";
import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// Phones only allow encryption and passkeys on secure pages, so testing on one needs HTTPS.
export default defineConfig(({ mode, command }) => ({
  // Share only the public deployer address with the local API. Production has its own environment.
  define: command === "serve" ? {
    "import.meta.env.VITE_DEPLOYER": JSON.stringify(loadEnv(mode, "../api", "VITE_DEPLOYER").VITE_DEPLOYER ?? ""),
  } : {},
  plugins: [react(), tailwind(), ...(mode === "phone" ? [basicSsl()] : [])],
  server: {
    port: 5180,
    strictPort: true,
    host: mode === "phone",
    proxy: { "/api": { target: "http://localhost:8788", rewrite: (path) => path.replace(/^\/api/, "") } },
  },
}));
