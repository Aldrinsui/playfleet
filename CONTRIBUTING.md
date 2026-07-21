# Contributing to playfleet

Thanks for interest. This project is intentionally small and readable — prefer clarity over framework sprawl.

## Dev setup

```bash
export DATABASE_URL=postgres://playfleet:playfleet@localhost:5432/playfleet
npm install
npm run db:migrate
npm run smoke:install
npm run dev:api
npm run dev:worker   # second terminal
```

Requirements: Node ≥ 20, Postgres 16+, Chromium available to Playwright (or `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`).

## Checks before a PR

```bash
npm run typecheck
npm run build
npm run test:classify
# Manual: flaky job eventually succeeds; two tenants cannot read each other’s jobs
```

## Design principles

1. **Tenant isolation is non-negotiable** — other-tenant resources return 404, not 403.  
2. **Classify before retry** — `APP_ASSERTION` must not loop.  
3. **Workers are dumb and safe** — claim with `SKIP LOCKED`; never trust client clocks for scheduling beyond `next_run_at`.  
4. **Secrets** — API keys hashed (SHA-256); shown once. Webhook secrets used for outbound HMAC only.  
5. **Explainability** — if you can’t describe a module in 60s, simplify it.

## Project map

| Path | Role |
|------|------|
| `src/app.ts` | HTTP API |
| `src/auth.ts` | API keys |
| `src/classify.ts` | Failure taxonomy |
| `src/worker/` | Claim / run / retry |
| `src/sessions.ts` | Agent browser sessions |
| `src/artifacts.ts` / `webhooks.ts` | Side effects |
| `examples/smoke` | Job fixtures |
| `examples/agent-login` | Session demo client |

## PR etiquette

- One concern per PR.  
- Update README/BENCHMARKS when behavior or perf claims change.  
- No drive-by dependency upgrades without a reason.  
- New endpoints: authz test (cross-tenant 404) + happy path.

## Good first issues

See [GOOD_FIRST_ISSUES.md](GOOD_FIRST_ISSUES.md).

## License

By contributing, you agree your work is under the MIT license.
