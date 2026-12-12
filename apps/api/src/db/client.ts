import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = join(currentDir, "..", "..", "drizzle");

// Strips the file: prefix from DATABASE_URL.
function resolveDbPath(databaseUrl: string): string {
  return databaseUrl.startsWith("file:") ? databaseUrl.slice("file:".length) : databaseUrl;
}

// Opens SQLite with WAL and foreign keys, then runs migrations.
export function createDb(databaseUrl: string) {
  const dbPath = resolveDbPath(databaseUrl);
  if (dbPath !== ":memory:") {
    const dir = dirname(dbPath);
    if (dir && dir !== "." && !existsSync(dir)) mkdirSync(dir, { recursive: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });

  return db;
}

export type Db = ReturnType<typeof createDb>;
