# Bringing a group's records over from ScoutsTracker

This is a one-time copy for a group that is moving: a Scouter of the group brings over the group's
own records, once. It is not a link between the two sites, it does not run on a schedule, and it
does not come back for more.

There are two ways. Either way nothing is changed on ScoutsTracker, and the tracker never keeps
your ScoutsTracker password or PIN.

Take a backup of the tracker's database first if it already holds anything. Only a Scouter of the
group should do this, for the group's own records, and within what ScoutsTracker's terms allow.

## From the IT page

Set `ST_IMPORT=on` in `deploy/.env` and rebuild (`docker compose up -d --build`): the image then
carries a browser, which makes it several hundred MB larger. People with the "it" permission get
*Import from ScoutsTracker* on the IT page.

1. **Sign in.** Your ScoutsTracker email address, password and security PIN, and the sections to
   bring over. The import acts for you and as you: it signs in with your own login, once, and
   opens the pages you could open yourself, in a browser that has no window. It reads only what
   your login may see. Your sign-in details stay in memory for that run only: not in the
   database, a file or a log.
   You also tick that you accept ScoutsTracker's terms of service: a browser it has not seen
   before is asked to accept them, and the import presses Accept for you, in your name. Read them
   first. Section 5.4 says not to use automated means. A program reading the pages for you is
   still a program, even once and on your behalf, so whether that fits is not ours to say: going
   ahead is your own decision, and asking ScoutsTracker's makers is the sure way to know. The
   second way below, a copy made on your own computer and loaded from the command line, reads the
   pages the same way.
2. **Copy.** Each section in turn, with a line saying what is happening. A large group takes ten
   minutes or more; the page can be left and come back to. A section whose login has a different
   PIN is named, and can be tried again with its own.
3. **Check.** What loading would change, counted for each section. Nothing has been written yet.
4. **Load.** Members, badges and events of every section copied, or of none if anything fails; then
   the files attached to events, and qualifications. The copy is removed from the server.

A copy nobody loads is thrown away after half an hour. One import runs at a time, and who started
and loaded it is in the audit record (no sign-in details).

## From a terminal

For a server without the browser in it. On your own computer, from a checkout:

```sh
pnpm install
pnpm --filter server exec playwright install chromium
pnpm --filter server copy:scoutstracker                 # every section you can sign in to
pnpm --filter server copy:scoutstracker scouts group    # or only some
```

It asks for the same three things, hidden as you type, and writes a folder `scoutstracker-copy`
with one folder for each section and a `summary.txt`. The copy holds members' private details
(addresses, health notes): keep it on a computer you trust, never put it in a repository, and
delete it once it is loaded.

Then load it. On the server, with the copy folder on it:

```sh
cd deploy
docker compose run --rm -v /path/to/scoutstracker-copy:/copy:ro app node server/dist/import/all.js /copy
```

or from a checkout, against the database named in `.env`:

```sh
pnpm --filter server import:scoutstracker /path/to/scoutstracker-copy
```

## What comes over

- the badge catalogue with its requirements, and the pictures ScoutsTracker holds for them
- patrols and other small groups, members and where they have been (each section they were in),
  their private details (sealed with `DATA_KEY`), email addresses, and which family addresses may
  see which youth
- badge progress: requirements done and ready, tallies (nights, hikes, hours), badges awarded
- events with sign-ups, attendance, payments, activity forms and signed consent forms, and the
  files attached to events
- Scouters' qualifications and their expiry dates

What does not: old emails, and invitations nobody answered.

Records are matched on ScoutsTracker's own ids, so loading a newer copy later updates what is
there and adds what is new; it does not duplicate. A person who is in several sections is joined
into one member.

## Letting people in

The import makes members, not sign-ins. The first leader is named by `FIRST_LEADER_EMAIL`; they
add the other leaders on the People page. A parent or youth can sign in once their address is on
the member's record and on your Cloudflare Access list.

## Known gaps

- Some badge pictures are not in the records ScoutsTracker hands over; those badges show without
  a picture until one is added on the badge's page.
- The copying depends on how ScoutsTracker's pages work today and stops working when they change.
  It has been used on one group.
