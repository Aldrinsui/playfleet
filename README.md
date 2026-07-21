# playfleet

Multi-tenant **Playwright execution control plane**: jobs, workers, failure classification, retries, API keys.

> Status: **M4 public launch** — tenant isolation + API keys. Built in public by [Criston Mascarenhas](https://criston.dev).

## Why

CI `npx playwright test` is fine until you need tenant isolation, concurrency caps, artifact retention, and retries that don’t hide real failures. playfleet is that control plane.

## Quick start

```bash
docker compose up --build -d
open http://localhost:8080          # landing
curl -s localhost:8080/health | jq .
```

### Local (no Docker for app)

```bash
cp .env.example .env
npm install && npm run db:migrate && npm run smoke:install
npm run dev:api      # t1
npm run dev:worker   # t2
```

## Demo bar (M4) — two tenants cannot see each other

```bash
# Bootstrap tenants (open in development; prod needs X-Bootstrap-Secret)
A=$(curl -s -X POST localhost:8080/v1/tenants \
  -H 'content-type: application/json' \
  -d '{"name":"Acme","slug":"acme","maxConcurrency":2}')
B=$(curl -s -X POST localhost:8080/v1/tenants \
  -H 'content-type: application/json' \
  -d '{"name":"Beta","slug":"beta","maxConcurrency":1}')

KEY_A=$(echo "$A" | jq -r .apiKey.secret)
KEY_B=$(echo "$B" | jq -r .apiKey.secret)

JOB_A=$(curl -s -X POST localhost:8080/v1/jobs \
  -H "Authorization: Bearer $KEY_A" \
  -H 'content-type: application/json' \
  -d '{"name":"acme-only"}' | jq -r .job.id)

# Tenant B cannot read A's job
curl -s -o /tmp/b.json -w "%{http_code}" \
  -H "Authorization: Bearer $KEY_B" \
  localhost:8080/v1/jobs/$JOB_A
# → 404

# Tenant A can
curl -s -H "Authorization: Bearer $KEY_A" \
  localhost:8080/v1/jobs/$JOB_A | jq .job.name
# → "acme-only"
```

## Auth

| Header | Value |
|--------|--------|
| `Authorization` | `Bearer pfk_live_…` |
| or `X-API-Key` | `pfk_live_…` |

Secrets are shown **once** at create time; only SHA-256 hashes are stored.

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET` | `/` | public | Landing page |
| `GET` | `/health` | public | |
| `POST` | `/v1/tenants` | bootstrap | Create tenant + first key |
| `GET` | `/v1/me` | key | Tenant + usage |
| `POST` | `/v1/api-keys` | key | Mint another key |
| `POST` | `/v1/jobs` | key | Scoped to tenant |
| `GET` | `/v1/jobs` | key | Tenant-only list |
| `GET` | `/v1/jobs/:id` | key | 404 if other tenant |
| `GET` | `/v1/jobs/:id/attempts` | key | Attempt timeline |

Production: set `BOOTSTRAP_SECRET` and send `X-Bootstrap-Secret` on `POST /v1/tenants`.

## Concurrency

- Each tenant has `maxConcurrency` (default 2).
- Workers only claim a job if that tenant’s **running** count is below the cap.
- Enqueue hard-cap = `maxConcurrency * 10` (429 `TENANT_QUOTA`).

## Failure taxonomy (M3)

| Code | Default |
|------|---------|
| `INFRA_*` / `APP_NAV_TIMEOUT` / `UNKNOWN` | retry |
| `APP_ASSERTION` / `AUTH_FAILED` / `TENANT_QUOTA` | **no retry** |

## Roadmap

- [x] M0–M3
- [x] M4 Multi-tenant + API keys
- [ ] M5 Artifacts + webhooks + dashboard
- [ ] M6 Session mode (`connectOverCDP`)
- [ ] M7 Polish / benchmarks

## Stack

TypeScript · Node · Hono · Drizzle · Postgres · Redis · Docker · Playwright

## License

MIT
