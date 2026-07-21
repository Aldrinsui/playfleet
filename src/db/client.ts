import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is required (e.g. postgres://playfleet:playfleet@localhost:5433/playfleet)",
    );
  }
  return url;
}

const connectionString = requireDatabaseUrl();

/** Single shared client — fine for M1 single-process API. */
export const sql = postgres(connectionString, {
  max: 10,
  idle_timeout: 20,
  connect_timeout: 10,
});

export const db = drizzle(sql, { schema });
