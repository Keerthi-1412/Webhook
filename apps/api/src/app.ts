import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppConfig } from "./config.js";
import type { Db } from "./db/client.js";
import { adminRoutes } from "./routes/admin.js";
import { ingestRoutes } from "./routes/ingest.js";
import { mountStaticUi } from "./static-ui.js";

// Builds the app with health, admin, ingest and UI routes.
export function createApp(deps: { db: Db; config: AppConfig }) {
  const { db, config } = deps;
  const app = new Hono();

  app.get("/healthz", (c) => c.json({ ok: true }));

  app.use("/api/*", cors({ origin: config.publicOrigin }));
  app.route("/api", adminRoutes(db, config));

  app.route("/in", ingestRoutes(db, config));

  // Serve the built UI in production; does nothing in local dev.
  mountStaticUi(app);

  return app;
}
