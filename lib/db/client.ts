import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { config } from "@/lib/config";
import * as schema from "./schema";

/**
 * Both supported drivers implement the same Drizzle query builder over the same
 * Postgres dialect, so one type describes the handle the application sees.
 */
export type Database = PostgresJsDatabase<typeof schema>;

/**
 * One connection per process. In development Next.js re-evaluates modules on
 * every change, so the handle is parked on `globalThis` to avoid opening a new
 * embedded Postgres (and holding a second lock on its data directory) per edit.
 */
const globalForDb = globalThis as unknown as {
  __marketerlabsDb?: Promise<Database>;
};

async function createClient(): Promise<Database> {
  if (config.databaseUrl) {
    const [{ drizzle }, postgresModule] = await Promise.all([
      import("drizzle-orm/postgres-js"),
      import("postgres"),
    ]);
    const sql = postgresModule.default(config.databaseUrl, {
      max: 5,
      idle_timeout: 20,
      prepare: false,
    });
    return drizzle(sql, { schema });
  }

  // Embedded Postgres. This is real Postgres compiled to WebAssembly, so the
  // same SQL and the same Drizzle schema run here and against a hosted
  // database — moving to one is a connection string, not a rewrite.
  const [{ drizzle }, { PGlite }] = await Promise.all([
    import("drizzle-orm/pglite"),
    import("@electric-sql/pglite"),
  ]);
  const client = await PGlite.create({ dataDir: config.embeddedDbPath });
  return drizzle(client, { schema }) as unknown as Database;
}

export function getDb(): Promise<Database> {
  globalForDb.__marketerlabsDb ??= createClient();
  return globalForDb.__marketerlabsDb;
}

export { schema };
