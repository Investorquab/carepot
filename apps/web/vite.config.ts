import react from "@vitejs/plugin-react";
import { createServer, defineConfig, type Plugin } from "vite";

// In development the site also serves the API on its own address, as in production:
// from the server on this machine, or the hosted one (`pnpm demo` sets CAREPOT_API).
const target = process.env.CAREPOT_API ?? "http://localhost:8787";

/**
 * Writes the first page into index.html, so that it shows before any script has
 * loaded and can be read without one. Every other address gets the same file; a
 * line in it clears the text there.
 */
const firstPage = (): Plugin => ({
  name: "carepot:first-page",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    async handler(html) {
      const vite = await createServer({
        appType: "custom",
        // Not the folder a running development server keeps its own files in.
        cacheDir: "node_modules/.vite-first-page",
        logLevel: "error",
        mode: "production",
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, hmr: false, ws: false },
      });
      try {
        const page = await vite.ssrLoadModule("/src/prerender.tsx");
        return html.replace('<div id="root"></div>', () => `<div id="root">${page.firstPage()}</div>`);
      } finally {
        await vite.close();
      }
    },
  },
});

export default defineConfig({
  plugins: [react(), firstPage()],
  // The Stellar SDK and the generated pot client expect Node's `global` and `Buffer`.
  define: { global: "globalThis" },
  resolve: { alias: { buffer: "buffer/" } },
  server: {
    port: 5173,
    proxy: {
      "/api": { target, changeOrigin: true, rewrite: (path) => path.replace(/^\/api/, "") },
      "/.well-known/stellar.toml": { target, changeOrigin: true },
    },
  },
});
