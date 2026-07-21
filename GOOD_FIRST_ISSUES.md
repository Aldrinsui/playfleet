# Good first issues

Sized for a first-time contributor (few hours). Pick one, open a PR referencing the issue id below.

When filing on GitHub, copy the title + acceptance criteria. Labels: `good first issue`, `help wanted`.

---

### GFI-1 — Dashboard: show sessions list
**Area:** `public/dashboard.html`  
**Why:** Jobs UI exists; sessions (M6) are API-only.  
**Acceptance:**
- After API key login, list `GET /v1/sessions`  
- Show status, browser, idle/hard expiry  
- Button to create a quick session and copy `wsEndpoint`  
- Delete session  

---

### GFI-2 — `GET /v1/jobs` status filter
**Area:** `src/app.ts`  
**Why:** Clients poll the full list.  
**Acceptance:**
- Query `?status=queued|running|succeeded|failed`  
- Invalid status → 400  
- Still tenant-scoped  

---

### GFI-3 — Webhook delivery list endpoint
**Area:** `src/webhooks.ts`, `src/app.ts`  
**Why:** Debugging failed deliveries today needs SQL.  
**Acceptance:**
- `GET /v1/webhooks/:id/deliveries?limit=50`  
- Tenant-scoped via webhook ownership  
- Returns event, success, statusCode, createdAt (no secrets)  

---

### GFI-4 — Structured job cancel
**Area:** worker + API  
**Why:** Only terminal paths today.  
**Acceptance:**
- `POST /v1/jobs/:id/cancel` for `queued` (and optionally `running` with best-effort)  
- Sets `failureClass=USER_CANCELLED`  
- Cross-tenant → 404  

---

### GFI-5 — Bench: multi-worker mode
**Area:** `scripts/bench.mjs`  
**Why:** README claims linear scale without a script.  
**Acceptance:**
- Env `BENCH_WORKERS` documents starting N workers externally  
- Bench reports jobs/min and notes worker count  
- Update `docs/BENCHMARKS.md` template  

---

### GFI-6 — Session connect version header
**Area:** `src/sessions.ts` serialize  
**Why:** Agent clients hit Playwright version mismatch (428).  
**Acceptance:**
- Session payload includes `playwrightVersion` from server package  
- Example agent-login prints a clear error if client mismatches  

---

## Not good first issues (on purpose)

- Changing retry/classification semantics  
- Auth crypto changes  
- Public WS edge proxy for sessions  
- Multi-region / sharding design  

Those need design discussion first.
