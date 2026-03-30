# ── Stage 1: deps ─────────────────────────────────────────────────────────────
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production && npm cache clean --force

# ── Stage 2: runtime ──────────────────────────────────────────────────────────
FROM node:20-alpine AS runtime
RUN apk add --no-cache dumb-init
WORKDIR /app

# Copy deps from stage 1
COPY --from=deps /app/node_modules ./node_modules

# Copy source
COPY . .

# Non-root user for security
RUN addgroup -g 1001 nodejs && adduser -S agrochain -u 1001
RUN chown -R agrochain:nodejs /app
USER agrochain

# Cloud Run expects PORT env variable (default 8080)
ENV PORT=8080 NODE_ENV=production

EXPOSE 8080

# dumb-init handles signals correctly
ENTRYPOINT ["/usr/bin/dumb-init", "--"]
CMD ["node", "server.js"]
