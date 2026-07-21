import { loadApiEnv } from "./config.js";
import { createApp } from "./app.js";
import { serve } from "@hono/node-server";

async function main() {
  const env = loadApiEnv();
  const app = createApp();

  console.log(
    `playfleet API listening on http://${env.HOST}:${env.PORT} (${env.NODE_ENV})`,
  );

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
