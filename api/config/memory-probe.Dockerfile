# The memory probe's server image (api/scripts/memory-probe.js builds and removes it). Build context: api/.
# Node 24 as in Cloud Run (--base-image=nodejs24); production dependencies only, as the buildpack installs.
FROM node:24-bookworm-slim
WORKDIR /api/src
COPY src/package.json src/package-lock.json ./
RUN npm ci
COPY src/ ./
RUN npm run schema:build && npm prune --omit=dev
COPY scripts/memory-probe-server.js scripts/memory-probe-stubs.js /api/scripts/
USER node
CMD ["node", "--expose-gc", "/api/scripts/memory-probe-server.js"]
