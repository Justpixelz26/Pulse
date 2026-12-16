# Pulse engine worker. Build from the repo root:
#   docker build -f infrastructure/worker.Dockerfile -t pulse-worker .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/worker ./apps/worker
RUN pnpm install --frozen-lockfile --filter @pulse/worker... \
 && pnpm --filter @pulse/worker build

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
# Bundled output only: no source, no dev deps, no secrets.
COPY --from=build /repo/apps/worker/dist ./dist
RUN useradd --system --uid 10001 pulse && mkdir -p /run/secrets/treasury && chown -R pulse /run/secrets/treasury
USER pulse
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Run with --no-deprecation to keep logs clean; logs are JSON lines on stdout.
CMD ["node", "--no-deprecation", "dist/main.cjs"]
