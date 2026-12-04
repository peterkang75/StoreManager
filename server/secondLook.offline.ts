// Try the second look on screens the robot already saved — nothing is sent to any supplier, no order is touched.
//   ANTHROPIC_API_KEY=… npx tsx server/secondLook.offline.ts <site> <picture.png> [page.html] "<the script's message>"
// Each run is one paid call (about 4 US cents). Prints what it would have said.
import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
process.env.DATABASE_URL ??= "postgres://unused@127.0.0.1:1/unused";
(async () => {
  const [site, png, a, b] = process.argv.slice(2), html = b ? a : null, message = b ?? a ?? "";
  if (!site || !png) { console.log("usage: secondLook.offline.ts <site> <picture.png> [page.html] \"<message>\""); process.exit(1); }
  if (!process.env.ANTHROPIC_API_KEY) { console.log("no key — second look skipped"); process.exit(1); }
  const { diagnose } = await import("./secondLook");
  const pageText = html ? fs.readFileSync(html, "utf8").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 12000) : null;
  console.log(JSON.stringify(await diagnose(new Anthropic(), { site, message, lines: [], note: null, deliverOn: null, shotB64: fs.readFileSync(png).toString("base64"), pageText }), null, 2));
  process.exit(0);
})();
