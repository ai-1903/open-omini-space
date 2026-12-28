# syntax=docker/dockerfile:1

FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ARG PNPM_VERSION=11.18.0
RUN corepack enable \
 && corepack prepare "pnpm@${PNPM_VERSION}" --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prefer-offline

# 展平 sharp 平台二进制，确保 standalone 运行时可解析 @img/*
RUN set -eux; \
    mkdir -p /app/node_modules/@img; \
    for dir in /app/node_modules/.pnpm/@img+*/node_modules/@img/*; do \
      [ -e "$dir" ] || continue; \
      cp -aL "$dir" /app/node_modules/@img/; \
    done

FROM deps AS ops-deps
RUN mkdir -p /ops/node_modules \
 && cp -aL /app/node_modules/drizzle-orm /ops/node_modules/drizzle-orm \
 && cp -aL /app/node_modules/postgres /ops/node_modules/postgres \
 && find /ops/node_modules -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.cts' -o -name '*.d.mts' \) -delete
COPY --chown=root:root docker/ops.mjs /ops/ops.mjs

FROM base AS builder
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN mkdir -p /ops \
 && ./node_modules/.bin/esbuild src/lib/db/seed.ts \
      --bundle --platform=node --format=esm --target=node24 \
      --conditions=react-server --log-limit=0 \
      --external:sharp --external:pg-native \
      --alias:next/cache=./docker/seed-stubs/next-cache.mjs \
      --alias:next/headers=./docker/seed-stubs/next-headers.mjs \
      --banner:js='import{createRequire as __cr}from"module";const require=__cr(import.meta.url);' \
      --outfile=/ops/seed.mjs

RUN pnpm build

FROM builder AS release
RUN mkdir -p /seed \
 && cp -a /app/.next/standalone/. /seed/ \
 && mkdir -p /seed/.next \
 && cp -a /app/.next/static /seed/.next/static \
 && cp -a /app/public /seed/public

FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 --ingroup nodejs nextjs

COPY --from=release --chown=nextjs:nodejs /seed /opt/app-seed
COPY --chown=root:root docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY --from=ops-deps --chown=root:root /ops /opt/ops
COPY --from=builder --chown=nextjs:nodejs /ops/seed.mjs /opt/app-seed/tools/seed.mjs

RUN mkdir -p /app/storage/uploads \
 && chown -R nextjs:nodejs /app/storage \
 && chmod +x /usr/local/bin/entrypoint.sh

USER nextjs
EXPOSE 3000

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
