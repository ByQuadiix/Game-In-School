# KI-Firma: one container, game on :8080, admin on :8081.
# Build: docker compose build   Run: docker compose up -d

# ---- build stage: install everything, build UIs and server bundle ----
FROM node:26-trixie-slim AS build
WORKDIR /app
# Manifests first so the dependency layer is cached between code changes.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
COPY admin/package.json admin/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY config config
COPY shared shared
COPY server server
COPY client client
COPY admin admin
RUN npm run build

# Runtime dependencies only (the server bundle keeps npm packages external).
# better-sqlite3 and @node-rs/argon2 ship prebuilt binaries: no compiler needed.
RUN rm -rf node_modules \
 && npm ci --omit=dev --no-audit --no-fund --workspace server --include-workspace-root=false \
 && rm -rf node_modules/@ki-firma \
 && npm cache clean --force

# ---- runtime stage ----
FROM node:26-trixie-slim
ENV NODE_ENV=production \
    GAME_PORT=8080 \
    ADMIN_PORT=8081 \
    DATA_DIR=/data \
    BACKUP_DIR=/backups \
    CONFIG_DEFAULTS_DIR=/app/config-defaults \
    CONFIG_DIR=/config \
    CLIENT_DIST=/app/public/game \
    ADMIN_DIST=/app/public/admin
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server/dist ./dist
COPY --from=build /app/client/dist ./public/game
COPY --from=build /app/admin/dist ./public/admin
COPY --from=build /app/config ./config-defaults
RUN mkdir -p /data /backups /config && chown node:node /data /backups
USER node
EXPOSE 8080 8081
VOLUME ["/data", "/backups"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "dist/healthcheck.js"]
CMD ["node", "--enable-source-maps", "dist/main.js"]
