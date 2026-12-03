# Single-stage syntax avoids features introduced after Docker Engine 1.13.
# Runtime compatibility still requires a supported host kernel and Docker Engine.
FROM node:24-bookworm-slim

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build \
    && npm prune --omit=dev \
    && npm cache clean --force \
    && mkdir -p /app/.data \
    && chown -R node:node /app/.data /app/.next

ENV NODE_ENV=production \
    KINDAY_DB_PATH=/app/.data/kinday.sqlite

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/api/v1/square').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# npm start binds to 127.0.0.1 for local development; containers must bind all interfaces.
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
