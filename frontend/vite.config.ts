import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const proxy = {
  "/api": {
    target: process.env.MDFINTRACK_API_TARGET ?? "http://127.0.0.1:5000",
  },
};
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    dedupe: ["react", "react-dom"],
  },
  optimizeDeps: {
    include: ["react-dom/client", "react-hook-form", "@hookform/resolvers/zod"],
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy,
    // Revalidate dev modules after a restart or a new dependency optimization.
    headers: { "Cache-Control": "no-cache" },
  },
  preview: { host: "127.0.0.1", port: 5173, strictPort: true, proxy },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    maxWorkers: 2,
    testTimeout: 15_000,
  },
  build: {
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id))
            return "react";
          if (/\/node_modules\/(recharts|d3-[^/]+|victory-vendor)\//.test(id))
            return "charts";
          if (
            /\/node_modules\/(@reduxjs\/toolkit|redux|redux-thunk|immer|reselect|react-redux)\//.test(
              id,
            )
          )
            return "state";
          if (/\/node_modules\/zod\//.test(id)) return "validation";
        },
      },
    },
  },
});
