import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.");
  }
  return new Pool({ connectionString, max: 10 });
}

// Reuse one pool across hot reloads in development.
const globalForDb = globalThis as unknown as { ryderPool?: Pool };
const pool = globalForDb.ryderPool ?? createPool();
if (process.env.NODE_ENV !== "production") globalForDb.ryderPool = pool;

export const db = drizzle({ client: pool, schema });
export type Db = typeof db;
export { schema };
