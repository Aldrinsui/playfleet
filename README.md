# playfleet

Multi-tenant **Playwright execution control plane**: jobs, workers, failure classification, artifacts, webhooks, and (later) long-lived browser sessions.

> Status: **M2** — worker claims jobs and runs Playwright. Built in public by [Criston Mascarenhas](https://criston.dev).

## Why

CI `npx playwright test` is fine until you need tenant isolation, concurrency caps, artifact retention, and retries that don’t hide real failures. playfleet is that control plane — the generalized shape of production browser-automation systems.

## Quick start

### Option A — Docker Compose (recommended)

```bash
docker compose up --build -d
curl -s localhost:8080/health | jq .
```

Starts **postgres**, **api**, and **worker** (Playwright browsers included in the worker image).

### Option B — Local API + worker

```bash
# infra (or use a local Postgres on 5432)
docker compose up -d postgres redis minio

cp .env.example .env
# If bare Postgres on 5432, set:
# DATABASE_URL=postgres://playfleet:playfleet@localhost:5432/playfleet

npm install
npm run db:migrate
npm run smoke:install   # examples/smoke + Chromium

# terminal 1
npm run dev:api

# terminal 2
npm run dev:worker
```

### Demo bar (M2)

```bash
# enqueue default smoke (examples/smoke @smoke on Chromium)
curl -s -X POST localhost:8080/v1/jobs \
  -H 'content-type: application/json' \
  -d '{"name":"smoke"}' | jq .

# poll until terminal
ID=…   # from response
watch -n1 "curl -s localhost:8080/v1/jobs/$ID | jq '{status,exitCode,workerId,errorMessage}'"

# expect within ~60s:
# { "status": "succeeded", "exitCode": 0, "workerId": "worker-…", "errorMessage": null }
```

Negative path:

```bash
curl -s -X POST localhost:8080/v1/jobs \
  -H 'content-type: application/json' \
  -d '{"name":"should-fail","payload":{"expectFail":true}}' | jq .
# → status failed, exitCode != 0, stdout/stderr captured
```

## API

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Liveness + DB ping |
| `POST` | `/v1/jobs` | Create job → `queued` |
| `GET` | `/v1/jobs` | List recent jobs (`?limit=1..100`) |
| `GET` | `/v1/jobs/:id` | Job detail incl. `stdout` / `stderr` / `exitCode` |

### Job payload (M2)

```json
{
  "browser": "chromium",
  "projectDir": "examples/smoke",
  "timeoutMs": 60000,
  "expectFail": false,
  "command": null
}
```

Defaults run `npx playwright test --project=chromium --grep @smoke` under `examples/smoke`.

## How the worker works

1. Poll Postgres for oldest `queued` job  
2. Claim with `FOR UPDATE SKIP LOCKED` → `running`  
3. Spawn Playwright in the project dir  
4. Persist exit code + truncated stdout/stderr → `succeeded` / `failed`

## Roadmap

- [x] M0 Repo + vision  
- [x] M1 API + Postgres job rows + compose  
- [x] M2 Worker runs Playwright  
- [ ] M3 Retries + failure taxonomy  
- [ ] M4 Multi-tenant + API keys  
- [ ] M5 Artifacts + webhooks + dashboard  
- [ ] M6 Session mode (`connectOverCDP`)  
- [ ] M7 Polish / benchmarks  

## Failure taxonomy (preview — enforced in M3)

| Code | Default |
|------|---------|
| `INFRA_BROWSER_CRASH` | retry |
| `INFRA_TIMEOUT` | retry once |
| `APP_ASSERTION` | no retry |
| `AUTH_FAILED` | no retry |
| `TENANT_QUOTA` | reject |

## Stack

TypeScript · Node · Hono · Drizzle · Postgres · Redis · Docker · Playwright

## License

MIT
