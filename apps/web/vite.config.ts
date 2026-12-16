import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // The Stellar SDK and the generated pot client expect Node's `global` and `Buffer`.
  define: { global: "globalThis" },
  resolve: { alias: { buffer: "buffer/" } },
  server: { port: 5173 },
});
