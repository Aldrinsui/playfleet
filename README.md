# playfleet

Multi-tenant **Playwright execution control plane**: jobs, workers, failure classification, artifacts, webhooks, and (later) long-lived browser sessions.

> Status: early public build. Spec: see milestones below. Built in public by [Criston Mascarenhas](https://criston.dev).

## Why

CI `npx playwright test` is fine until you need tenant isolation, concurrency caps, artifact retention, and retries that don’t hide real failures. playfleet is that control plane — the generalized shape of production browser-automation systems.

## Quick start (M1+)

```bash
docker compose up -d
curl -s localhost:8080/health
# more as milestones land
```

## Roadmap

- [x] Repo + vision
- [ ] M1 API + Postgres job rows + compose
- [ ] M2 Worker runs Playwright
- [ ] M3 Retries + failure taxonomy
- [ ] M4 Multi-tenant + API keys
- [ ] M5 Artifacts + webhooks + dashboard
- [ ] M6 Session mode (`connectOverCDP`)
- [ ] M7 Polish / benchmarks

## Failure taxonomy (preview)

| Code | Default |
|------|---------|
| `INFRA_BROWSER_CRASH` | retry |
| `INFRA_TIMEOUT` | retry once |
| `APP_ASSERTION` | no retry |
| `AUTH_FAILED` | no retry |
| `TENANT_QUOTA` | reject |

## Stack

TypeScript · Node · Playwright · Postgres · Redis · Docker

## License

MIT
