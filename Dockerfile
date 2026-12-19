# syntax=docker/dockerfile:1

# ---- Stage 1: install production dependencies only ----
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- Stage 2: small runtime image ----
FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    PORT=3000

# Patch OS packages, and remove npm/yarn: the running app never needs a package
# manager, and every tool left in the image is something a scanner (or attacker) can find.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg

WORKDIR /app

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node scripts ./scripts

# Never run as root inside the container.
USER node
EXPOSE 3000

# Docker checks LIVENESS only. Readiness (database etc.) is for the load balancer.
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "scripts/healthcheck.js"]

# Exec form (JSON array): Node receives SIGTERM directly and can shut down gracefully.
CMD ["node", "src/server.js"]
