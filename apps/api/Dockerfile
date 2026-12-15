# Build from the repo root:
#   fly deploy --config apps/api/fly.toml --dockerfile apps/api/Dockerfile .
FROM node:26-slim
RUN npm install --global pnpm@11.1.3
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --prod --filter "@meridio/api..."
ENV NODE_ENV=production
WORKDIR /app/apps/api
CMD ["node", "src/main.ts"]
