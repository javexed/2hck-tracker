# 2hck-tracker

A tracker for a Scout group: members and sections, badges and progress, events
and who is coming, messages by email and text, Adventure Application Forms and
emergency response plans, camp plans, fees, and reports. It was built by a
volunteer for one Scouts Canada group to replace a service that is closing, and
is published in case it is useful to another.

This is an independent, volunteer-built project. It is not affiliated with,
endorsed by or sponsored by Scouts Canada or ScoutsTracker; their names are used
only to describe what the software works with. It is young, written quickly, and
holds children's personal details when in use: read [SECURITY.md](SECURITY.md)
before running it for real people.

- `web/`: Vue 3, Vite, Vue Router, Pinia; its components are in `web/src/ui`
- `server/`: Fastify 5 on Node 24, Kysely on Postgres 17, numbered SQL migrations
- `shared/`: the record shapes (TypeBox) used by both
- `deploy/`: Dockerfile and Compose files
- `studio/`: an experimental chat window for asking an AI to change the app (see below)

## Trying it on your own computer

```sh
pnpm install
cp .env.example .env
echo "DATA_KEY=$(openssl rand -base64 32)" >> .env   # seals private details
pnpm dev:db               # Postgres in Docker on 127.0.0.1:5433
pnpm dev:server           # http://127.0.0.1:3000, runs the migrations
pnpm --filter server seed # a made-up troop to look at
pnpm dev:web              # http://127.0.0.1:5173, /api goes to the server
pnpm test                 # against the dev Postgres
```

`DEV_EMAIL` in `.env` stands in for the sign-in: every request counts as that
person, so the development server listens on this computer only. Two more
settings help when trying things: `MESSAGING=test` keeps every email and text in
the tracker's test centre instead of sending it, and `VIEW_AS=on` shows a switch
for looking at the pages as a parent, a youth or another role.

A new tracker has no badges: the badge catalogue is not part of this repository.
A group that uses ScoutsTracker can bring its own records over, catalogue
included: see [docs/importing-from-scoutstracker.md](docs/importing-from-scoutstracker.md). Registrations and training can be read from MyScouts: see [docs/importing-from-myscouts.md](docs/importing-from-myscouts.md).

## Sign-in

There are no passwords. In production the tracker must sit behind
[Cloudflare Access](https://www.cloudflare.com/zero-trust/products/access/),
which signs people in (with Google, or a code sent by email). The server checks
Access's token on every request (signature, issuer, audience, expiry), then
looks the address up in its own `person` table: someone signed in but not on the
group's list is refused.

## Running it for a group

On a host that nothing on the internet reaches directly, from a checkout:

```sh
cd deploy
cp env.example .env       # fill in; it stays on the server, never in git
docker compose --profile tunnel up -d --build
```

The app is not published on any port: only `cloudflared`, connecting out to
Cloudflare, reaches it. Create the Access application before the tunnel's
public hostname, so the site is never open without a sign-in. Back up the
database and keep `DATA_KEY` apart from the backups.

Times are those of Toronto, and hospital search looks in Canada: both are still
written into the code.

## The Studio (experimental)

`studio/` is off unless its Compose profile is started. It lets the people you
allow into it describe a change in a chat window; a builder on another computer
has an AI write the change, runs the tests, puts it on a preview copy, and
anyone allowed into the Studio can then publish it to the real tracker. It is
reached from the preview copy; on the real tracker's own address it stays shut
unless `STUDIO_ON_LIVE=on` is set, and then only for people who manage sign-ins
and those given the "studio" tick. That is
a great deal of trust in those people and in the tests. Leave it off unless you
have read `studio/server.mjs` and `studio/builder/builder.mjs` and want exactly
that.

## Records

No member records are ever committed here.

## Licence

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or
[MIT license](LICENSE-MIT) at your option. What is not ours to license is in
[NOTICE](NOTICE).
