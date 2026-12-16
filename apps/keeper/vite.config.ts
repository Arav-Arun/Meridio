import { defineConfig } from "vite";

/** Puts the keeper in one file, laid out the way Vercel wants a finished build. The settings in `vercel/` are copied next to it. */
export default defineConfig({
  publicDir: "vercel",
  ssr: { noExternal: true },
  build: {
    ssr: "src/edge.ts",
    outDir: ".vercel/output",
    copyPublicDir: true,
    emptyOutDir: true,
    rolldownOptions: { output: { entryFileNames: "functions/keeper.func/index.mjs", codeSplitting: false } },
  },
});
