# playfleet

Multi-tenant **Playwright execution control plane**: jobs, workers, failure classification, retries, API keys, artifacts, webhooks, **agent sessions**.

> Status: **M6** — session mode (connect to a hosted browser).

## Demo bar (M6)

External script drives a hosted browser:

```bash
export PLAYFLEET_API_KEY=pfk_live_…
cd examples/agent-login && npm install && npm start
# → POST /v1/sessions → chromium.connect(ws) → login flow → DELETE session
```

## Quick start (local)

```bash
export DATABASE_URL=postgres://playfleet:playfleet@localhost:5432/playfleet
npm install
# Chromium for sessions (or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)
npx playwright install chromium   # when supported on your OS
npm run db:migrate
npm run dev:api      # :8080 (+ session reaper)
npm run dev:worker  # job runner
```

## Sessions API

| Method | Path | Notes |
|--------|------|--------|
| POST | `/v1/sessions` | Boot browser; returns `connect.wsEndpoint` |
| GET | `/v1/sessions` | List (tenant-scoped) |
| GET | `/v1/sessions/:id` | Detail + connect info if ready |
| POST | `/v1/sessions/:id/keepalive` | Reset idle TTL |
| DELETE | `/v1/sessions/:id` | Close browser |

```bash
curl -s -X POST localhost:8080/v1/sessions \
  -H "Authorization: Bearer $PF_KEY" \
  -H 'content-type: application/json' \
  -d '{"name":"agent","idleTtlMs":120000,"hardTtlMs":600000}' | jq .

# Playwright client
# const browser = await chromium.connect(session.connect.wsEndpoint)
```

**TTL:** idle default 5m (no keepalive), hard default 30m.  
**Bind:** `127.0.0.1` (same host / SSH tunnel). Override `SESSION_BIND_HOST`.  
**Quota:** active sessions + running jobs ≤ tenant `maxConcurrency`.

## Other endpoints

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| GET | `/` | no | Landing |
| GET | `/dashboard` | browser key | Light UI |
| GET | `/health` | no | Liveness |
| POST | `/v1/tenants` | bootstrap | Create tenant + first key |
| GET | `/v1/me` | yes | Tenant + usage |
| POST | `/v1/api-keys` | yes | Mint another key |
| POST/GET | `/v1/jobs` | yes | Job queue |
| GET | `/v1/jobs/:id` | yes | Detail + attempts + artifacts |
| GET | `/v1/artifacts/:id/download` | yes | Stream file |
| GET/POST/DELETE | `/v1/webhooks` | yes | Signed callbacks |

### Webhook signature

```
X-Playfleet-Signature: sha256=<hmac_hex>
X-Playfleet-Event: job.succeeded | job.failed | job.terminal
```

## Architecture

```
Agent script ──POST /v1/sessions──▶ API (launchServer)
     │                                  │
     └── chromium.connect(ws) ◀─────────┘  idle/hard TTL reaper

Jobs path: API ──queue──▶ Worker(s) ── Playwright test + artifacts + webhooks
```

## Roadmap

| Milestone | Status |
|-----------|--------|
| M0–M5 | done |
| **M6 session mode** | **done** |
| M7 polish for recruiters | next |

## License

MIT — built in public for the job-search portfolio.
