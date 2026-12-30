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
# What rarely changes comes first, so a change to the tracker's own code does not install everything
# (or download the browser) again.
COPY --from=build /src/package.json /src/pnpm-lock.yaml /src/pnpm-workspace.yaml ./
COPY --from=build /src/shared/package.json shared/
COPY --from=build /src/server/package.json server/
RUN pnpm install --prod --frozen-lockfile --filter server... && pnpm store prune
# ST_IMPORT=on or MYSCOUTS_IMPORT=on at build time puts a browser in the image, for the IT page's imports
# (several hundred MB). Without it the image has none and that page says so.
ARG ST_IMPORT=off
ARG MYSCOUTS_IMPORT=off
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN if [ "$ST_IMPORT" = "on" ] || [ "$MYSCOUTS_IMPORT" = "on" ]; then pnpm --filter server exec playwright install --with-deps --only-shell chromium && rm -rf /var/lib/apt/lists/*; fi
COPY --from=build /src/shared/dist shared/dist
COPY --from=build /src/server/dist server/dist
COPY --from=build /src/server/migrations server/migrations
COPY --from=build /src/web/dist web/dist
RUN mkdir -p /import && chown node:node /import
ENV NODE_ENV=production WEB_DIR=/app/web/dist PORT=3000
USER node
EXPOSE 3000
CMD ["node", "server/dist/index.js"]
