import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import type { DB } from "./types";

const globalForDb = globalThis as unknown as { db?: DB };

export function getDb(): DB {
  if (!globalForDb.db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local.");
    globalForDb.db = drizzle(postgres(url), { schema }) as unknown as DB;
  }
  return globalForDb.db;
}
