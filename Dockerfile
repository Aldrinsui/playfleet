# Build stage — compile TypeScript control plane
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY tsconfig.json drizzle.config.ts ./
COPY src ./src
COPY drizzle ./drizzle

RUN npm run build

# API runtime (no browsers)
FROM node:22-bookworm-slim AS api
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY public ./public
COPY docker/entrypoint-api.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 8080
ENTRYPOINT ["/entrypoint.sh"]

# Worker runtime — official Playwright image (browsers + OS deps)
FROM mcr.microsoft.com/playwright:v1.53.1-jammy AS worker
WORKDIR /app
ENV NODE_ENV=production
ENV WORKSPACE_ROOT=/app

RUN apt-get update && apt-get install -y --no-install-recommends zip \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY examples ./examples

# Install smoke fixture deps (browsers already in base image)
WORKDIR /app/examples/smoke
RUN npm install --omit=dev=false \
  && npx playwright install chromium \
  && npm cache clean --force

WORKDIR /app
COPY docker/entrypoint-worker.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENTRYPOINT ["/entrypoint.sh"]
