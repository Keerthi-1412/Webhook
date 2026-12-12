import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";

const TEST_ADMIN_TOKEN = "test-admin-token";

export function createTestApp(envOverrides: Record<string, string> = {}) {
  const config = loadConfig({
    ADMIN_TOKEN: TEST_ADMIN_TOKEN,
    DATABASE_URL: ":memory:",
    PUBLIC_ORIGIN: "http://localhost:5173",
    ...envOverrides,
  } as NodeJS.ProcessEnv);
  const db = createDb(config.databaseUrl);
  const app = createApp({ db, config });
  return { app, config, db };
}

export function authHeaders(token = TEST_ADMIN_TOKEN): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

// Untyped JSON reader for tests.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readJson(res: Response): Promise<any> {
  return res.json();
}
