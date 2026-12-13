/**
 * The load-test database: same server as DATABASE_URL, database name ryder_load.
 * Every load script goes through `loadDatabaseUrl()`, which refuses anything not ending in _load,
 * so they can never touch the dev (ryder) or test (ryder_test) database.
 */
export function loadDatabaseUrl(): string {
  const base = process.env.LOAD_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!base) throw new Error("DATABASE_URL is not set (see .env.example).");
  const url = new URL(base);
  if (!process.env.LOAD_DATABASE_URL) url.pathname = "/ryder_load";
  const name = url.pathname.slice(1);
  if (!name.endsWith("_load")) throw new Error(`Refusing to use database "${name}": load scripts only run on a database ending in _load.`);
  return url.toString();
}

export function databaseName(url: string): string {
  return new URL(url).pathname.slice(1);
}

export async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const t = performance.now();
  const value = await fn();
  const ms = performance.now() - t;
  return { ms, value };
}
