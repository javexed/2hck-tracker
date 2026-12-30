# Security

When in use, this tracker holds children's names, contacts and health notes.

## Reporting a problem

Please do not open a public issue for something that could expose records.
Use "Report a vulnerability" under this repository's Security tab on GitHub.
This is a volunteer project: reports are read, but there is no promised time.

## If you run it

- Keep it behind Cloudflare Access, with no port published: see the README.
- `DEV_EMAIL`, `VIEW_AS` and `MESSAGING=test` are for development and preview
  copies. `DEV_EMAIL` is refused when `NODE_ENV=production`.
- Keep `DATA_KEY` and the database backups in different places.
- The Studio lets the people allowed into it change the running code. It is off
  by default; leave it off unless you mean that.
- There is no rate limiting: Cloudflare is the only thing in front of it.
