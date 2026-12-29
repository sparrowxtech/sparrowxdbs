# syntax=docker/dockerfile:1
# ============================================================================
# SPARROWX SOVEREIGN SELF-HOSTED DOCKERFILE (OVH UBUNTU SERVER)
# ============================================================================
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN --mount=type=cache,target=/root/.npm \
    if [ -f package-lock.json ]; then \
      npm ci --legacy-peer-deps --prefer-offline --no-audit --no-fund || npm install --legacy-peer-deps --prefer-offline --no-audit --no-fund; \
    else \
      npm install --legacy-peer-deps --prefer-offline --no-audit --no-fund; \
    fi

COPY . .

# Canonical Domain & Primary Environment Configuration
ENV NODE_OPTIONS="--max-old-space-size=2048"
ENV VITE_SOVEREIGN_SELF_HOSTED="true"
ENV VITE_APP_URL="https://db.sparrowx.net"
ENV SITE_URL="https://db.sparrowx.net"
ENV PUBLIC_URL="https://db.sparrowx.net"
ENV VITE_SITE_URL="https://db.sparrowx.net"
ENV VITE_API_URL="https://db.sparrowx.net"
ENV VITE_SPARROWX_API_URL="https://db.sparrowx.net"
ENV VITE_SPARROWX_WS_URL="wss://db.sparrowx.net/realtime"
ENV VITE_SUPABASE_URL="https://db.sparrowx.net"
ENV VITE_SUPABASE_ANON_KEY="spx_ovh_sovereign_key"
ENV ADDITIONAL_REDIRECT_URLS="https://db.sparrowx.net/**,https://sec.sparrowx.net/**,https://api.sparrowx.net/**"
ENV GOTRUE_SITE_URL="https://db.sparrowx.net"

RUN npm run build

# ============================================================================
# Deploy Worker Runtime Image (for docker-compose.prod.yml target: worker)
# ============================================================================
FROM node:22-alpine AS worker

WORKDIR /app
ENV NODE_ENV="production"

RUN apk add --no-cache git docker-cli docker-cli-buildx ca-certificates curl certbot

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/worker ./worker
COPY --from=builder /app/src ./src
COPY --from=builder /app/drizzle ./drizzle
COPY --from=builder /app/services.config.json ./services.config.json

CMD ["npx", "tsx", "worker/deploy-worker.ts"]

# ============================================================================
# Production Runtime Image (default build target)
# ============================================================================
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV="production"
ENV PORT="3000"
ENV HOST="0.0.0.0"
ENV VITE_APP_URL="https://db.sparrowx.net"
ENV SITE_URL="https://db.sparrowx.net"
ENV PUBLIC_URL="https://db.sparrowx.net"
ENV VITE_SITE_URL="https://db.sparrowx.net"
ENV VITE_API_URL="https://db.sparrowx.net"
ENV VITE_SPARROWX_API_URL="https://db.sparrowx.net"
ENV VITE_SPARROWX_WS_URL="wss://db.sparrowx.net/realtime"
ENV SPARROWX_DATA_DIR="/app/data"

RUN mkdir -p /app/data /app/src/lib

RUN --mount=type=cache,target=/root/.npm \
    npm install --no-save --no-package-lock --omit=dev --no-audit --no-fund ssh2 basic-ftp

COPY --from=builder /app/.output ./.output
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/ovh ./ovh
COPY --from=builder /app/drizzle ./drizzle
COPY --from=builder /app/services.config.json ./services.config.json
COPY --from=builder /app/src/lib/migrated-seed.json ./src/lib/migrated-seed.json

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/health >/dev/null 2>&1 || exit 1

CMD ["node", "ovh/node-server.mjs"]
