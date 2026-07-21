# playfleet

Multi-tenant **Playwright execution control plane**: jobs, workers, failure classification, artifacts, webhooks, and (later) long-lived browser sessions.

> Status: **M3** — retries + failure taxonomy. Built in public by [Criston Mascarenhas](https://criston.dev).

## Why

CI `npx playwright test` is fine until you need tenant isolation, concurrency caps, artifact retention, and retries that don’t hide real failures. playfleet is that control plane — the generalized shape of production browser-automation systems.

## Quick start

### Option A — Docker Compose

```bash
docker compose up --build -d
curl -s localhost:8080/health | jq .
```

### Option B — Local

```bash
cp .env.example .env
# bare Postgres example:
# DATABASE_URL=postgres://playfleet:playfleet@localhost:5432/playfleet

npm install
npm run db:migrate
npm run smoke:install

npm run dev:api      # t1
npm run dev:worker   # t2
```

## Demo bar (M3)

Flaky suite fails twice as `APP_NAV_TIMEOUT`, then succeeds — attempt history shows why:

```bash
curl -s -X POST localhost:8080/v1/jobs \
  -H 'content-type: application/json' \
  -d '{
    "name":"flaky-demo",
    "payload":{
      "suite":"flaky",
      "flakeFails":2,
      "retry":{"maxAttempts":5,"backoffMs":300}
    }
  }' | jq .

ID=…  # from response
# poll
curl -s localhost:8080/v1/jobs/$ID | jq '{status,attemptCount,failureClass,attempts:[.attempts[]|{n:.attemptNumber,class:.failureClass,decision,exitCode}]}'
```

Expect eventually:

```json
{
  "status": "succeeded",
  "attemptCount": 3,
  "attempts": [
    { "n": 1, "class": "APP_NAV_TIMEOUT", "decision": "retry" },
    { "n": 2, "class": "APP_NAV_TIMEOUT", "decision": "retry" },
    { "n": 3, "class": null, "decision": "succeed" }
  ]
}
```

Hard assertion (no blind retry):

```bash
curl -s -X POST localhost:8080/v1/jobs \
  -H 'content-type: application/json' \
  -d '{"name":"assert","payload":{"suite":"expect-fail","retry":{"maxAttempts":5}}}' | jq .
# → failed after 1 attempt, failureClass=APP_ASSERTION
```

## API

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Liveness + DB ping |
| `POST` | `/v1/jobs` | Create job → `queued` |
| `GET` | `/v1/jobs` | List jobs |
| `GET` | `/v1/jobs/:id` | Job + **attempts[]** |
| `GET` | `/v1/jobs/:id/attempts` | Attempt timeline only |

### Payload knobs

```json
{
  "suite": "smoke | flaky | expect-fail",
  "browser": "chromium",
  "flakeFails": 2,
  "timeoutMs": 60000,
  "retry": {
    "maxAttempts": 3,
    "backoffMs": 500,
    "backoffFactor": 2,
    "maxBackoffMs": 30000
  }
}
```

## Failure taxonomy

| Code | Default |
|------|---------|
| `INFRA_BROWSER_CRASH` | retry |
| `INFRA_TIMEOUT` | retry |
| `INFRA_WORKER` | retry |
| `APP_NAV_TIMEOUT` | retry (flake-ish) |
| `APP_ASSERTION` | **no retry** |
| `AUTH_FAILED` | no retry |
| `TENANT_QUOTA` | no retry |
| `UNKNOWN` | retry until maxAttempts |

Classifier: `src/classify.ts` (ordered heuristics). Retries re-queue with `nextRunAt` backoff; workers claim via `FOR UPDATE SKIP LOCKED`.

## Roadmap

- [x] M0 Repo + vision
- [x] M1 API + Postgres job rows + compose
- [x] M2 Worker runs Playwright
- [x] M3 Retries + failure taxonomy
- [ ] M4 Multi-tenant + API keys
- [ ] M5 Artifacts + webhooks + dashboard
- [ ] M6 Session mode (`connectOverCDP`)
- [ ] M7 Polish / benchmarks

## Stack

TypeScript · Node · Hono · Drizzle · Postgres · Redis · Docker · Playwright

## License

MIT
