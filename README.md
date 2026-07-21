# playfleet

Multi-tenant **Playwright execution control plane**: jobs, workers, failure classification, retries, API keys, artifacts, webhooks.

> Status: **M5** — artifacts + signed webhooks + light dashboard.

## Demo bar (M5)

Submit → fail → retry → download trace zip; webhook fires on terminal state. Dashboard at `/dashboard`.

```bash
# 1. bootstrap tenant
curl -s -X POST localhost:8080/v1/tenants \
  -H 'content-type: application/json' \
  -d '{"name":"Demo","slug":"demo-m5"}' | jq .
export PF_KEY='…secret once…'

# 2. webhook sink (optional)
# python3 -m http.server won't work; use webhook.site or:
# npx localtunnel / a requestbin URL
curl -s -X POST localhost:8080/v1/webhooks \
  -H "Authorization: Bearer $PF_KEY" \
  -H 'content-type: application/json' \
  -d '{"url":"https://webhook.site/YOUR-UUID","events":["job.terminal"]}' | jq .

# 3. flaky job (retries then succeeds; stores logs + playwright-output zip)
curl -s -X POST localhost:8080/v1/jobs \
  -H "Authorization: Bearer $PF_KEY" \
  -H 'content-type: application/json' \
  -d '{"name":"flaky-m5","payload":{"suite":"flaky","flakeFails":2,"retry":{"maxAttempts":5,"backoffMs":300}}}' | jq .

# 4. poll + download artifacts
JOB=…
curl -s localhost:8080/v1/jobs/$JOB -H "Authorization: Bearer $PF_KEY" | jq '.job | {status,attemptCount,artifacts}'
# GET /v1/artifacts/:id/download with same Bearer header
```

Open **http://localhost:8080/dashboard**, paste the API key.

## Quick start (local)

```bash
# Postgres (or docker compose up postgres -d)
export DATABASE_URL=postgres://playfleet:playfleet@localhost:5432/playfleet
npm install
npm run db:migrate
npm run dev:api      # :8080
npm run dev:worker  # claims jobs, writes data/artifacts
```

Smoke fixtures need Playwright browsers once:

```bash
cd examples/smoke && npx playwright install chromium
```

## Auth

| Header | Value |
|--------|--------|
| `Authorization` | `Bearer pfk_live_…` |
| or `X-API-Key` | `pfk_live_…` |

Secrets are SHA-256 hashed at rest. Shown once on create.

## Endpoints

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| GET | `/` | no | Landing |
| GET | `/dashboard` | browser key | Light UI |
| GET | `/health` | no | Liveness |
| POST | `/v1/tenants` | bootstrap | Create tenant + first key |
| GET | `/v1/me` | yes | Tenant + usage |
| POST | `/v1/api-keys` | yes | Mint another key |
| POST | `/v1/jobs` | yes | Enqueue |
| GET | `/v1/jobs` | yes | List (tenant-scoped) |
| GET | `/v1/jobs/:id` | yes | Detail + attempts + artifacts |
| GET | `/v1/jobs/:id/artifacts` | yes | Artifact list |
| GET | `/v1/artifacts/:id/download` | yes | Stream file |
| GET/POST/DELETE | `/v1/webhooks` | yes | Signed callbacks |

### Webhook signature

```
X-Playfleet-Signature: sha256=<hmac_hex>
X-Playfleet-Event: job.succeeded | job.failed | job.terminal
X-Playfleet-Delivery: <id>
```

HMAC-SHA256 over the raw JSON body with the webhook secret (`whsec_…`).

## Architecture

```
Client + API key
    │
    ▼
 Hono API ── Postgres (tenants, jobs, attempts, artifacts, webhooks)
    │
    ▼
 Worker(s) ── claim (SKIP LOCKED + tenant concurrency)
    │         ├── Playwright (trace on → zip under ARTIFACTS_DIR)
    │         ├── classify + retry / terminal
    │         └── HMAC webhooks on terminal
```

## Roadmap

| Milestone | Status |
|-----------|--------|
| M0 scaffold | done |
| M1 API + queue | done |
| M2 worker executes | done |
| M3 retries + classification | done |
| M4 multi-tenant + API keys | done |
| **M5 artifacts + webhooks + dashboard** | **done** |

## License

MIT — built in public for the job-search portfolio.
