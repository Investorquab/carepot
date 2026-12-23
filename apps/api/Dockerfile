# The Carepot API: indexer, fee sponsor, rates, demo families and the test anchor.
# Build from the repository root:  docker build -f apps/api/Dockerfile -t carepot-api .
# Run with a volume for its database (every setting is optional, see apps/api/.env.example):
#   docker run -p 8787:8787 -v carepot-data:/app/apps/api/data carepot-api
FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json packages/core/
COPY packages/pot-client/package.json packages/pot-client/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @carepot/api... --ignore-scripts
COPY packages/core packages/core
COPY packages/pot-client packages/pot-client
COPY apps/api/src apps/api/src
COPY apps/api/demo-receipts apps/api/demo-receipts
COPY contracts/releases contracts/releases
COPY apps/api/tsconfig.json apps/api/
RUN mkdir -p /app/apps/api/data && chown -R node:node /app/apps/api/data
USER node
WORKDIR /app/apps/api
ENV NODE_ENV=production PORT=8787
EXPOSE 8787
CMD ["node", "--import", "tsx", "src/server.ts"]
