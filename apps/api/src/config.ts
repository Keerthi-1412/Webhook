export interface AppConfig {
  adminToken: string;
  databaseUrl: string;
  port: number;
  publicOrigin: string;
  bodyMaxBytes: number;
  workerId: string;
  logLevel: string;
  ssrfProtect: boolean;
}

// Reads settings from env vars with local-friendly defaults.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    adminToken: env.ADMIN_TOKEN ?? "dev-admin-token",
    databaseUrl: env.DATABASE_URL ?? "file:./data/webhook-lab.sqlite",
    port: Number(env.PORT ?? 8787),
    publicOrigin: env.PUBLIC_ORIGIN ?? "http://localhost:8787",
    bodyMaxBytes: Number(env.BODY_MAX_BYTES ?? 1_048_576),
    workerId: env.WORKER_ID ?? `worker-${Math.random().toString(36).slice(2, 10)}`,
    logLevel: env.LOG_LEVEL ?? "info",
    ssrfProtect: (env.SSRF_PROTECT ?? "false").toLowerCase() === "true",
  };
}
