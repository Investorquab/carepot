import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the site also serves the API on its own address, as in production:
// from the server on this machine, or the hosted one (`pnpm demo` sets CAREPOT_API).
const target = process.env.CAREPOT_API ?? "http://localhost:8787";

export default defineConfig({
  plugins: [react()],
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
