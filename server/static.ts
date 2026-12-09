import express, { type Express } from "express";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  // Files under /assets carry their contents in their name, so a phone may keep them for good; everything else
  // (the page, the icons, sw.js) is checked with the server on every open, so a new version always shows.
  app.use(express.static(distPath, {
    setHeaders: (res, file) => res.setHeader("Cache-Control", file.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache"),
  }));

  // a file name from an older version: say it is gone (the app then reloads itself) — never answer a script with the page
  app.use("/assets", (_req, res) => res.status(404).end());

  // fall through to index.html if the file doesn't exist
  app.use("*", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
