# Build from the repository root with Docker Compose or Fly.
FROM node:26-slim
RUN npm install --global pnpm@11.1.3
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/keeper/package.json apps/keeper/
COPY packages/core/package.json packages/core/
RUN pnpm install --frozen-lockfile --prod --filter "@meridio/api..."
COPY packages/core/src packages/core/src
COPY apps/keeper/src apps/keeper/src
COPY apps/api/src apps/api/src
ENV NODE_ENV=production
WORKDIR /app/apps/api
CMD ["node", "src/main.ts"]
