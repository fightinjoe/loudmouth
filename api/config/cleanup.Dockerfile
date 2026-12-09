# Image of the daily anonymous user cleanup job (scripts/anonymous-cleanup.js,
# provisioned by scripts/provision-anonymous-cleanup.js). Build it with config/cleanup-cloudbuild.yaml.
FROM node:22-bookworm-slim
WORKDIR /workspace/src
COPY src/package.json src/package-lock.json ./
RUN npm ci
COPY src/ ./
RUN npm run schema:build && npm prune --omit=dev
WORKDIR /workspace
COPY scripts/anonymous-cleanup.js ./scripts/anonymous-cleanup.js
USER node
CMD ["node", "/workspace/scripts/anonymous-cleanup.js"]
