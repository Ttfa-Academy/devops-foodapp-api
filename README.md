# devops-foodapp-api

[![CI](https://github.com/Ttfa-Academy/devops-foodapp-api/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Ttfa-Academy/devops-foodapp-api/actions/workflows/ci.yml)
[![Security](https://github.com/Ttfa-Academy/devops-foodapp-api/actions/workflows/security.yml/badge.svg?branch=main)](https://github.com/Ttfa-Academy/devops-foodapp-api/actions/workflows/security.yml)
[![CodeQL](https://github.com/Ttfa-Academy/devops-foodapp-api/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/Ttfa-Academy/devops-foodapp-api/actions/workflows/codeql.yml)

A small **food-ordering REST API** built with **Node.js, Express 5 and MongoDB**, with **production-grade health checks** and **graceful shutdown**.

This repository is the hands-on project for the **TTFA Academy DevOps Engineer** course. The application is complete; during the course we build its **CI/CD pipeline** live, one step at a time.

> **Status:** application ready · CI pipeline: ready · CD pipeline: _next class_

---

## What's inside

| Path                               | What it is                                                               |
| ---------------------------------- | ------------------------------------------------------------------------ |
| `src/server.js`                    | Process entry point: startup, MongoDB connection, graceful shutdown      |
| `src/app.js`                       | Express app: routes, request IDs, access log, error handling             |
| `src/health/`                      | Liveness, readiness and startup checks ([details below](#health-checks)) |
| `src/routes/`                      | `menu` and `orders` endpoints                                            |
| `src/db.js`, `src/repositories.js` | MongoDB connection and data access                                       |
| `tests/unit/`                      | Fast tests with an in-memory fake database (no MongoDB needed)           |
| `tests/integration/`               | Tests against a real, throwaway MongoDB                                  |
| `Dockerfile`                       | Multi-stage, non-root image with a Docker `HEALTHCHECK`                  |
| `docker-compose.yml`               | Run the API with a local MongoDB, no Atlas needed                        |

## API

| Method | Path                   | Description                                                         |
| ------ | ---------------------- | ------------------------------------------------------------------- |
| `GET`  | `/`                    | Service name, version, release and endpoint list                    |
| `GET`  | `/api/menu`            | Available menu items (`?category=snacks` to filter)                 |
| `GET`  | `/api/menu/categories` | Categories with the number of available items                       |
| `GET`  | `/api/menu/:id`        | One menu item                                                       |
| `POST` | `/api/orders`          | Place an order                                                      |
| `GET`  | `/api/orders/:id`      | Read an order back                                                  |
| `GET`  | `/health`              | Public health summary (status and version only)                     |
| `GET`  | `/health/live`         | Liveness probe                                                      |
| `GET`  | `/health/ready`        | Readiness probe                                                     |
| `GET`  | `/health/startup`      | Startup probe                                                       |
| `GET`  | `/health/details`      | Full check results (internal: needs `x-health-token` in production) |

Example order:

```bash
curl -X POST http://localhost:3000/api/orders \
  -H "Content-Type: application/json" \
  -d '{"customerName":"Riya","items":[{"menuItemId":"paneer-roll","quantity":2},{"menuItemId":"masala-chai","quantity":1}]}'
```

Prices always come from the menu in the database. The client never sends prices.

---

## Health checks

A health check is not "return 200 if the process is up". Load balancers, Docker and Kubernetes each ask a **different question**, so the service answers each one separately.

| Endpoint          | Question it answers                                 | What it checks                                                                              | On failure                                                 |
| ----------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `/health/live`    | Is this process stuck? Should it be **restarted**?  | Only the process itself (the request is served, so the event loop is turning)               | Orchestrator restarts the container                        |
| `/health/ready`   | Should this instance **receive traffic** right now? | MongoDB ping with a timeout, event-loop delay, heap memory, required config, shutdown state | Load balancer stops sending it requests (no restart)       |
| `/health/startup` | Has the app **finished booting**?                   | DB connection and seeding complete                                                          | Orchestrator keeps waiting before running the other probes |

### Rules this service follows

1. **Liveness never checks the database.** If MongoDB goes down and liveness fails, every container gets restarted, the new ones can't reach MongoDB either, and you get a restart storm that turns a database blip into a full outage.
2. **Every dependency check has a timeout.** A database ping that hangs is treated as a failure (`HEALTH_DB_PING_TIMEOUT_MS`).
3. **Three states, not two.** Responses follow the IETF draft _Health Check Response Format for HTTP APIs_ (`application/health+json`):
   - `pass`: healthy → **200**
   - `warn`: healthy but worth a look (e.g. MongoDB is slow) → **200**, so it keeps serving traffic
   - `fail`: unhealthy → **503**
4. **Readiness results are cached for 1 second** and concurrent probes share one check, so frequent load-balancer probes can't overload MongoDB.
5. **Public responses hide internals.** `/health` returns only status and version; `/health/ready` returns per-check status without raw error text. Full details (latency, error messages) are on `/health/details`, which is token-protected in production.
6. **Every response says which build is running** (`version` and `releaseId`, the Git commit set via `GIT_SHA`), so you know _which_ release is healthy.

### Graceful shutdown

On `SIGTERM` (sent by Docker, ECS or Kubernetes during a deploy):

1. Readiness immediately returns **503**, so the load balancer stops sending new requests
2. Wait `SHUTDOWN_DELAY_MS` for the load balancer to notice
3. `server.close()`: stop accepting connections, let in-flight requests finish
4. Close the MongoDB connection
5. Exit, with a hard limit of `SHUTDOWN_TIMEOUT_MS`

The Dockerfile uses the **exec form** `CMD ["node", "src/server.js"]` so Node receives the signal directly. With the shell form (`CMD node src/server.js`) the signal goes to `/bin/sh` and the app is killed without draining.

---

## Run it locally

**Requirements:** Node.js 22 or newer (see `.nvmrc`) and a MongoDB connection string.

```bash
git clone https://github.com/Ttfa-Academy/devops-foodapp-api.git
cd devops-foodapp-api
npm ci
cp .env.example .env      # then put your MongoDB Atlas URI in MONGODB_URI
npm run dev               # http://localhost:3000
```

The menu is seeded automatically on first start.

**No Atlas account?** Use Docker instead:

```bash
docker compose up --build  # API on :3000 with a local MongoDB
```

## Tests and code quality

```bash
npm test                  # unit tests (+ integration tests if MONGODB_URI_TEST is set)
npm run test:unit         # unit tests only, no database needed
npm run lint              # ESLint
npm run format:check      # Prettier
```

Integration tests need `MONGODB_URI_TEST` pointing at a **throwaway** MongoDB (they drop their database afterwards). Never point them at real data.

## Configuration

All settings are environment variables. See [`.env.example`](.env.example) for the full list. The important ones:

| Variable               | Required      | Default              | Purpose                                        |
| ---------------------- | ------------- | -------------------- | ---------------------------------------------- |
| `MONGODB_URI`          | yes           |                      | MongoDB connection string                      |
| `MONGODB_DB`           | no            | `foodapp`            | Database name                                  |
| `PORT`                 | no            | `3000`               | HTTP port                                      |
| `GIT_SHA`              | no            | `local`              | Commit being run, reported by health endpoints |
| `HEALTH_DETAILS_TOKEN` | in production |                      | Unlocks `/health/details`                      |
| `SHUTDOWN_DELAY_MS`    | no            | `5000` in production | Wait before closing on shutdown                |

`.env` is git-ignored. **Never commit connection strings or tokens.**

---

## Course roadmap

- [x] Application, tests, Dockerfile
- [x] **CI:** checks on every pull request
  - Lint and formatting, unit and integration tests (Node 22 and 24, real MongoDB)
  - Security: dependency review, npm audit, secret scanning, CodeQL, Dependabot
  - Docker image: build, smoke test against the health endpoints, Trivy scan
- [ ] **CD:** build, release and deployment strategies (next class)

Built by [TTFA Academy](https://www.ttfaacademy.com) for the DevOps Engineer course.
