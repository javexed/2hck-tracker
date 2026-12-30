# The tracker's image: Fastify serving the built Vue pages. Built from the
# repository root: docker compose -f deploy/compose.yaml build
FROM node:24.24.0-slim AS build
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile
COPY shared shared
COPY server server
COPY web web
RUN pnpm build

FROM node:24.24.0-slim
WORKDIR /app
RUN corepack enable
COPY --from=build /src/package.json /src/pnpm-lock.yaml /src/pnpm-workspace.yaml ./
COPY --from=build /src/shared/package.json shared/
COPY --from=build /src/shared/dist shared/dist
COPY --from=build /src/server/package.json server/
COPY --from=build /src/server/dist server/dist
COPY --from=build /src/server/migrations server/migrations
COPY --from=build /src/web/dist web/dist
RUN pnpm install --prod --frozen-lockfile --filter server... && pnpm store prune
ENV NODE_ENV=production WEB_DIR=/app/web/dist PORT=3000
USER node
EXPOSE 3000
CMD ["node", "server/dist/index.js"]
