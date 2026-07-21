# Agent login example

External script that:

1. `POST /v1/sessions` on playfleet  
2. `chromium.connect(wsEndpoint)`  
3. Logs into a public demo site  
4. `DELETE /v1/sessions/:id`

## Run

```bash
# terminal A — API with Chromium available
export DATABASE_URL=postgres://playfleet:playfleet@localhost:5432/playfleet
npm run dev:api

# bootstrap key once
export PLAYFLEET_API_KEY=$(curl -s -X POST localhost:8080/v1/tenants \
  -H 'content-type: application/json' \
  -d '{"name":"Agent","slug":"agent-demo"}' | jq -r .apiKey.secret)

# terminal B
cd examples/agent-login
npm install
npx playwright install chromium   # client-side connect still needs playwright package
PLAYFLEET_URL=http://127.0.0.1:8080 PLAYFLEET_API_KEY=$PLAYFLEET_API_KEY npm start
```

**Note:** `wsEndpoint` is bound to `127.0.0.1` on the API host. Remote agents need an SSH tunnel or a future edge proxy.
