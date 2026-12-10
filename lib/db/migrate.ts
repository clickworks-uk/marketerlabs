/**
 * Applies the generated SQL migrations to whichever database is configured.
 * Safe to run repeatedly: Drizzle records what it has applied.
 */
import { config } from "@/lib/config";

export async function runMigrations(): Promise<void> {
  const migrationsFolder = "./drizzle";

  if (config.databaseUrl) {
    const [{ drizzle }, { migrate }, postgresModule] = await Promise.all([
      import("drizzle-orm/postgres-js"),
      import("drizzle-orm/postgres-js/migrator"),
      import("postgres"),
    ]);
    // A dedicated single connection: migrations must not share the pool.
    const sql = postgresModule.default(config.databaseUrl, { max: 1 });
    await migrate(drizzle(sql), { migrationsFolder });
    await sql.end();
    return;
  }

  const [{ drizzle }, { migrate }, { PGlite }] = await Promise.all([
    import("drizzle-orm/pglite"),
    import("drizzle-orm/pglite/migrator"),
    import("@electric-sql/pglite"),
  ]);
  const client = await PGlite.create({ dataDir: config.embeddedDbPath });
  await migrate(drizzle(client), { migrationsFolder });
  await client.close();
}

if (process.argv[1] && process.argv[1].includes("migrate")) {
  runMigrations()
    .then(() => {
      console.log("Migrations applied.");
      process.exit(0);
    })
    .catch((error) => {
      console.error("Migration failed:", error);
      process.exit(1);
    });
}
