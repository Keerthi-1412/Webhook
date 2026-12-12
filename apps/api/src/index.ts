import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { createWorker } from "./worker/worker.js";

const config = loadConfig();
const db = createDb(config.databaseUrl);
const app = createApp({ db, config });

// Delivery worker runs in the same process as the server.
const worker = createWorker(db, config.workerId, { ssrfProtect: config.ssrfProtect });
worker.start();

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`webhook-lab api listening on http://localhost:${info.port}`);
});
