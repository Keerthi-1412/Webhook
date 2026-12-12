import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Hono } from "hono";

const currentDir = dirname(fileURLToPath(import.meta.url));
// Built UI lives here in Docker; missing in local dev where Vite serves it.
const publicDir = join(currentDir, "..", "public");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

// Serves the built UI, falling back to index.html for unknown paths.
export function mountStaticUi(app: Hono) {
  if (!existsSync(publicDir)) return;

  app.get("*", async (c) => {
    const requestedPath = c.req.path === "/" ? "/index.html" : c.req.path;
    const filePath = join(publicDir, requestedPath);
    if (!filePath.startsWith(publicDir)) return c.text("Not found", 404);

    try {
      const data = await readFile(filePath);
      const contentType = MIME_TYPES[extname(filePath)] ?? "application/octet-stream";
      return c.body(data, 200, { "content-type": contentType });
    } catch {
      const indexHtml = await readFile(join(publicDir, "index.html"));
      return c.body(indexHtml, 200, { "content-type": "text/html; charset=utf-8" });
    }
  });
}
