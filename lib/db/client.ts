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
  __marketerlabsReady?: Promise<void>;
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

  /*
   * On a serverless host there is no writable project directory and nothing
   * survives between cold starts, so the embedded database runs in memory and
   * is built from the migrations on first use. That is a real, working
   * database for the life of the instance and it is NOT persistence: the app
   * says so on every screen rather than letting someone enter a week of data
   * and lose it. Setting DATABASE_URL replaces all of this.
   */
  const client = config.ephemeralDatabase
    ? await PGlite.create()
    : await PGlite.create({ dataDir: config.embeddedDbPath });
  const db = drizzle(client, { schema }) as unknown as Database;

  return db;
}

/**
 * Builds the schema and sample data for an in-memory database.
 *
 * Uses Drizzle's own migrator against the same `drizzle` folder a hosted
 * install uses, so a deployed preview cannot drift from a real one.
 */
async function buildEphemeral(db: Database): Promise<void> {
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  await migrate(db as never, { migrationsFolder: "./drizzle" });

  const { seed } = await import("./seed");
  await seed();

  /*
   * A preview with no deals, no clients and no brand record is not something
   * anyone can judge the product by, so the demonstration seeds run too. They
   * only ever run here: a real installation gets the base seed and nothing
   * else, because inventing a pipeline in someone's live database would be
   * considerably worse than an empty one.
   *
   * Everything they create is the same fictional sample data those scripts
   * already write, marked `sample_dataset` and barred from outreach.
   */
  for (const [name, load] of [
    ["brand", () => import("../../scripts/seed-brand")],
    ["revenue", () => import("../../scripts/seed-revenue")],
  ] as const) {
    try {
      const mod = await load();
      await (name === "brand"
        ? (mod as { seedBrand: () => Promise<void> }).seedBrand()
        : (mod as { seedRevenue: () => Promise<void> }).seedRevenue());
    } catch (error) {
      /* A missing demonstration seed is not worth failing the boot over. */
      console.error(`[db] ${name} sample data: ${(error as Error).message}`);
    }
  }
}

/**
 * True while the in-memory database is being built.
 *
 * `seed()` calls `getDb()` itself. Without this flag that call would await
 * the very promise the seeding is part of, and the process would hang with
 * no error — which is exactly what it did. While the build is running, a
 * re-entrant call gets the live connection instead of the readiness gate.
 */
let building = false;

export function getDb(): Promise<Database> {
  globalForDb.__marketerlabsDb ??= createClient();
  if (!config.ephemeralDatabase || building) return globalForDb.__marketerlabsDb;

  globalForDb.__marketerlabsReady ??= globalForDb.__marketerlabsDb.then(async (db) => {
    building = true;
    try {
      await buildEphemeral(db);
    } finally {
      building = false;
    }
  });

  return globalForDb.__marketerlabsReady.then(() => globalForDb.__marketerlabsDb as Promise<Database>);
}

export { schema };
