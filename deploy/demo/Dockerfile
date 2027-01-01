# A public demo in one image: the tracker and its own Postgres, with a made-up group. Nothing in it is kept:
# wherever it runs, a fresh start is a fresh group. Built from the repository root:
#   docker build -f deploy/demo/Dockerfile -t tracker-demo .
# (The first two stages are the tracker's own image, as in deploy/Dockerfile, without the import browser.)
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

FROM node:24.24.0-slim AS app
WORKDIR /app
RUN corepack enable
COPY --from=build /src/package.json /src/pnpm-lock.yaml /src/pnpm-workspace.yaml ./
COPY --from=build /src/shared/package.json shared/
COPY --from=build /src/server/package.json server/
RUN pnpm install --prod --frozen-lockfile --filter server... && pnpm store prune
COPY --from=build /src/shared/dist shared/dist
COPY --from=build /src/server/dist server/dist
COPY --from=build /src/server/migrations server/migrations
COPY --from=build /src/web/dist web/dist

FROM postgres:17.12-bookworm
COPY --from=app /usr/local/bin/node /usr/local/bin/node
COPY --from=app --chown=postgres:postgres /app /app
COPY --chmod=755 deploy/demo/start.sh /start.sh
# Not a secret: it seals made-up details in a database that is thrown away. Never use it for a real tracker.
ENV DATA_KEY=ZGVtby1vbmx5LWtleS1ub3QtYS1zZWNyZXQtMDAwMDA= \
    DATABASE_URL=postgres://postgres@127.0.0.1:5432/tracker \
    PGDATA=/demo/pgdata \
    NODE_ENV=production WEB_DIR=/app/web/dist PORT=3000 \
    PUBLIC_DEMO=on DEMO=on MESSAGING=test
# (The base image's own data folder is a volume: what a build writes there is not kept.)
RUN mkdir -p /demo && chown postgres:postgres /demo
USER postgres
WORKDIR /app
# Its socket is kept in /tmp: where this runs, /var/run/postgresql may not be there.
# The database is made here, with every table in it, so a start has only the group to add.
RUN initdb -D "$PGDATA" --auth-local=trust --auth-host=trust -U postgres >/dev/null \
 && printf "listen_addresses='127.0.0.1'\nunix_socket_directories='/tmp'\nfsync=off\nsynchronous_commit=off\nfull_page_writes=off\nshared_buffers=64MB\nmax_connections=30\nlogging_collector=off\n" >> "$PGDATA/postgresql.conf" \
 && pg_ctl -D "$PGDATA" -w start >/dev/null \
 && createdb -h 127.0.0.1 -U postgres tracker \
 && node --input-type=module -e "import { connect } from '/app/server/dist/db.js'; import { migrate } from '/app/server/dist/migrate.js'; const db = connect(process.env.DATABASE_URL); const ran = await migrate(db); console.log('tables made:', ran.length, 'steps'); await db.destroy()" \
 && pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null
EXPOSE 3000
CMD ["/start.sh"]
