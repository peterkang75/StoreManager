import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  root: path.resolve(import.meta.dirname, "client"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    // pages load on demand (App.tsx); without this every icon becomes its own tiny download
    rollupOptions: { output: { manualChunks: id => (id.includes("lucide-react") ? "icons" : undefined) } },
  },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
