import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const connectionString =
  process.env.DATABASE_URL ??
  "postgres://playfleet:playfleet@localhost:5433/playfleet";

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = join(__dirname, "../../drizzle");

async function main() {
  const client = postgres(connectionString, { max: 1 });
  const db = drizzle(client);

  console.log(`Migrating with DATABASE_URL host…`);
  await migrate(db, { migrationsFolder });
  console.log("Migrations complete.");
  await client.end({ timeout: 5 });
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
