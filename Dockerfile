# syntax=docker/dockerfile:1
# ============================================================================
# Multi-stage build: stage 1 installs dependencies, stage 2 is the small image
# we actually run. Build tools and caches from stage 1 never reach production.
# ============================================================================

# ---- Stage 1: install production dependencies only ----
# node:22-alpine = Node.js 22 on Alpine Linux, a very small base image.
FROM node:22-alpine AS deps
WORKDIR /app
# Copy ONLY the package files first. Docker caches this layer, so dependencies
# are re-installed only when package.json or package-lock.json change.
COPY package.json package-lock.json ./
# --omit=dev: skip test/lint tools; production doesn't need them.
RUN npm ci --omit=dev && npm cache clean --force

# ---- Stage 2: small runtime image ----
FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    PORT=3000

# Security hardening (added after the Trivy scan in CI found problems):
#  - `apk upgrade` installs the latest security fixes for Alpine's OS packages.
#  - Remove npm/npx/yarn/corepack: the running app never needs a package
#    manager, and npm's own bundled libraries had known HIGH/CRITICAL CVEs.
#    Every tool left in an image is something a scanner, or an attacker, can find.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg

WORKDIR /app

# Copy the installed dependencies from stage 1, then our source code.
# --chown=node:node makes the files belong to the non-root "node" user.
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node scripts ./scripts

# Never run as root inside the container: if the app is hacked, the attacker
# gets a limited user, not root.
USER node
EXPOSE 3000

# Docker checks LIVENESS only (is the process alive?). Readiness, which checks
# the database, is for the load balancer. See scripts/healthcheck.js.
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "scripts/healthcheck.js"]

# Exec form (JSON array): Node receives SIGTERM directly and can shut down
# gracefully. The shell form (CMD node src/server.js) would send the signal to
# /bin/sh instead, and the app would be killed without draining requests.
CMD ["node", "src/server.js"]
