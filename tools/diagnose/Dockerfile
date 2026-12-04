# M0 diagnostic page: tiny Node image, no build step needed.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data RUN_AS=node
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server.mjs ./
COPY public ./public
RUN mkdir -p /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
# Starts as root only to fix ownership of the bind-mounted /data,
# then server.mjs drops privileges to $RUN_AS before handling requests.
CMD ["node", "server.mjs"]
