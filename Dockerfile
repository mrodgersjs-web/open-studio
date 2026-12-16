# OpenStudio self-hosted on RIG: standalone Next.js server, ffmpeg included.
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM node:22-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=4388 HOSTNAME=0.0.0.0 \
    FFMPEG_PATH=ffmpeg MEDIA_DIR=/data/media
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/lib/db/migrate.mjs ./migrate.mjs
COPY --from=deps /app/node_modules/postgres ./node_modules/postgres
# The entry script applies migrations before the server starts.
RUN printf '#!/bin/sh\nset -e\nnode /app/migrate.mjs\nexec node /app/server.js\n' > /app/entry.sh && chmod +x /app/entry.sh \
  && mkdir -p /data/media
VOLUME /data/media
EXPOSE 4388
CMD ["/app/entry.sh"]
