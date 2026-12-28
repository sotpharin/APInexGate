# syntax=docker/dockerfile:1

FROM node:22.14-bookworm-slim AS build
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG SITE_NAME=APInexGate
ARG SITE_URL=https://apinex-gate.repsurvey.workers.dev
ENV SITE_NAME=$SITE_NAME
ENV SITE_URL=$SITE_URL

RUN npm run build && npm prune --omit=dev

FROM node:22.14-bookworm-slim
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8787
ENV SERVE_STATIC=1
ENV STATIC_DIR=/app/dist
ENV DB_PATH=/data/gateway.sqlite
ENV DATA_DIR=/data
ENV ACTIVITY_LOG_DIR=/data/activity-logs

COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY cloudflare/entrypoint.sh /entrypoint.sh

RUN chmod 755 /entrypoint.sh \
  && mkdir -p /data \
  && chown -R node:node /data /app

USER node
EXPOSE 8787
CMD ["/entrypoint.sh"]
