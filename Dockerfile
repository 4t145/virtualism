# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS builder

WORKDIR /app

# Install pnpm matching the workspace engine requirement (>=10.0.0)
RUN npm install -g pnpm@10

# Copy workspace manifests first for deterministic dependency installation and layer caching
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/assets/package.json ./packages/assets/
COPY packages/prompt-composer/package.json ./packages/prompt-composer/
COPY packages/state-mechanics/package.json ./packages/state-mechanics/
COPY packages/multi-actor/package.json ./packages/multi-actor/
COPY packages/compaction-rp/package.json ./packages/compaction-rp/
COPY packages/layer-frame/package.json ./packages/layer-frame/
COPY packages/bundle/package.json ./packages/bundle/
COPY apps/web/package.json ./apps/web/
COPY demos/companion-lin-wan/package.json ./demos/companion-lin-wan/
COPY demos/mistport-lantern/package.json ./demos/mistport-lantern/
COPY demos/dnd5e/package.json ./demos/dnd5e/
COPY profiles/virtualism/package.json ./profiles/virtualism/

RUN pnpm install --ignore-scripts

# Copy source trees and build TypeScript projects + DSH browser client bundles
COPY packages ./packages
COPY apps ./apps
COPY demos ./demos
COPY profiles ./profiles
COPY scripts ./scripts

RUN pnpm run build

FROM node:24-bookworm-slim AS runtime

WORKDIR /app

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps ./apps
COPY --from=builder /app/demos ./demos
COPY --from=builder /app/profiles ./profiles
COPY --from=builder /app/scripts ./scripts

RUN mkdir -p /data/.dsh

ENV DSH_HOME=/data/.dsh \
    NODE_ENV=production

VOLUME ["/data/.dsh"]

EXPOSE 3180

CMD ["node", "./scripts/start-web.mjs", "--host", "0.0.0.0", "--port", "3180", "--no-open"]
