import { loadApiEnv } from "./config.js";
import { createApp } from "./app.js";
import { serve } from "@hono/node-server";
import { startSessionReaper } from "./sessions.js";

async function main() {
  const env = loadApiEnv();
  const app = createApp();

  const stopReaper = startSessionReaper(15_000);
  const shutdown = () => {
    stopReaper();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  console.log(
    `playfleet API listening on http://${env.HOST}:${env.PORT} (${env.NODE_ENV})`,
  );
  console.log("session reaper on (idle/hard TTL)");

  serve({
    fetch: app.fetch,
    hostname: env.HOST,
    port: env.PORT,
  });
}

main().catch((err) => {
  console.error("Failed to start playfleet API:", err);
  process.exit(1);
});
