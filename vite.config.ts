import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

let shared: Set<string> | undefined; // everything App.tsx imports outright (not the pages it loads on demand)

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
    // Pages load on demand (App.tsx). Three files hold what every screen shares, so that a push renames only what changed
    // (before, one edited page renamed 69 of 77 files and the phone fetched them all again):
    // icons = lucide; vendor = the libraries the first screen needs; base = our own shared code the first screen needs.
    // Nothing imports the small entry file (main.tsx + App.tsx), which is the one that changes on every push.
    rollupOptions: { output: { manualChunks: (id, { getModuleInfo }) => {
      if (id.includes("lucide-react")) return "icons";
      if (/client\/src\/(main|App)\.tsx$/.test(id)) return;
      if (!shared) {
        shared = new Set<string>();
        const walk = (i: string) => { if (shared!.has(i)) return; shared!.add(i); getModuleInfo(i)?.importedIds.forEach(walk); };
        getModuleInfo(path.resolve(import.meta.dirname, "client/src/App.tsx"))?.importedIds.forEach(walk);
      }
      if (shared.has(id) && !/\.css$/.test(id)) return id.includes("node_modules") || id.startsWith("\0") ? "vendor" : "base";
    } } },
  },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
