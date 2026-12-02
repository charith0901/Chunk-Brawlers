# Chunk Brawlers: one container that serves the built client and runs the Colyseus server on one port.
FROM node:22-slim

ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable

WORKDIR /app

# Install dependencies first so this layer is cached when only source changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/world/package.json packages/world/
COPY packages/gameplay/package.json packages/gameplay/
COPY packages/modes/package.json packages/modes/
COPY packages/server/package.json packages/server/
COPY packages/client/app/package.json packages/client/app/
COPY packages/client/render/package.json packages/client/render/
COPY packages/client/input/package.json packages/client/input/
COPY packages/client/ui/package.json packages/client/ui/
COPY tests/integration/package.json tests/integration/
RUN pnpm install --frozen-lockfile

COPY packages ./packages
RUN pnpm --filter @cb/client-app build

ENV NODE_ENV=production PORT=8080 STATIC_DIR=/app/packages/client/app/dist
EXPOSE 8080
WORKDIR /app/packages/server
CMD ["pnpm", "start"]
