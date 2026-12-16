import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode, command }) => ({
  // Share only the public deployer address with the local API. Production has its own environment.
  define: command === "serve" ? {
    "import.meta.env.VITE_DEPLOYER": JSON.stringify(loadEnv(mode, "../api", "VITE_DEPLOYER").VITE_DEPLOYER ?? ""),
  } : {},
  plugins: [react(), tailwind()],
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      ...Object.fromEntries([1, 2, 3].map((n) => [`/keepers/${n}`, { target: `http://localhost:${8790 + n}`, rewrite: () => "/" }])),
      "/api": { target: "http://localhost:8788", rewrite: (path) => path.replace(/^\/api/, "") },
      // Programs that ask a sale link for JSON get its price, and people get the page. Vercel does the same.
      "/buy": { target: "http://localhost:8788", rewrite: (path) => path.replace(/^\/buy/, "/x402"), bypass: ({ url, headers }) => (headers.accept?.includes("application/json") ? undefined : url) },
    },
  },
}));
