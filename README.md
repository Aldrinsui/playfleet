# playfleet

Multi-tenant **Playwright execution control plane**: jobs, workers, failure classification, artifacts, webhooks, and (later) long-lived browser sessions.

> Status: **M1 skeleton** — API + Postgres job rows. Built in public by [Criston Mascarenhas](https://criston.dev).

## Why

CI `npx playwright test` is fine until you need tenant isolation, concurrency caps, artifact retention, and retries that don’t hide real failures. playfleet is that control plane — the generalized shape of production browser-automation systems.

## Quick start

### Option A — Docker Compose (recommended)

```bash
docker compose up --build -d
curl -s localhost:8080/health | jq .
```

### Option B — Local API + Compose infra only

```bash
docker compose up -d postgres redis minio
cp .env.example .env
npm install
npm run db:migrate
npm run dev
```

### Demo bar (M1)

Create a job in `queued` state:

```bash
curl -s -X POST localhost:8080/v1/jobs \
  -H 'content-type: application/json' \
  -d '{"name":"smoke","payload":{"browser":"chromium","command":"npx playwright test"}}' | jq .

# → { "job": { "id": "…", "status": "queued", … } }

curl -s localhost:8080/v1/jobs/<id> | jq .
curl -s 'localhost:8080/v1/jobs?limit=5' | jq .
```

## API (M1)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Liveness + DB ping |
| `POST` | `/v1/jobs` | Create job (`name?`, `payload`) → `201` status `queued` |
| `GET` | `/v1/jobs` | List recent jobs (`?limit=1..100`) |
| `GET` | `/v1/jobs/:id` | Get one job |

## Roadmap

- [x] M0 Repo + vision
- [x] M1 API + Postgres job rows + compose
- [ ] M2 Worker runs Playwright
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

TypeScript · Node · Hono · Drizzle · Postgres · Redis · Docker · Playwright (M2)

## License

MIT
