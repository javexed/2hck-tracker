# Importing from MyScouts

MyScouts is Scouts Canada's register. The tracker can read its reports and bring over what MyScouts
decides: membership numbers, registration, and Scouter training. It is off unless the server is set up
with `MYSCOUTS_IMPORT=on` in `deploy/.env` and rebuilt (the image then carries a browser, several
hundred MB). People with the "it" permission get *Import from MyScouts* on the IT page.

## Check, then load

1. **Sign in.** Your MyScouts user name and password. The server types them into MyScouts' own sign-in
   page with a browser that has no window. They stay in memory for that copy only: not in the
   database, a file or a log.
2. **Copy.** The membership listing and the training report, as CSV, exactly as MyScouts offers them.
   Nothing is changed in MyScouts.
3. **Check.** What loading would change, with nothing written yet, and lists of what needs a person:
   people in MyScouts and not in the tracker, people active in the tracker and not on the MyScouts
   list, registrations that are not "Active", email addresses that differ, and courses with no
   matching qualification. A copy not loaded within half an hour is thrown away.
4. **Load.** All of it or none of it. Take a backup first. The copy is then removed from the server.

## What it changes, and what it leaves

- **Matched** by membership number; failing that by first and last name, when exactly one member of
  that kind (youth or Scouter) has the name. The number is then filled in, or corrected to MyScouts'.
- **MyScouts decides:** membership number, registration status, Scouting year, and "renewed for next
  year". They show on the member's page with the day they were read.
- **Training:** the newest completed record of each course. A course that matches a qualification the
  tracker has (Respect in Sport, Child and Youth Safety, first aid, Wood Badge and so on) updates it.
  A course that runs out and has no match gets a qualification of its own, under "MyScouts". A date
  the tracker holds that is later than MyScouts' is kept.
- **Left alone:** names, addresses, phones, email addresses, sections and patrols. Nobody is added,
  removed or made inactive. Police record checks are not read yet.

Running it again updates, and a second run with nothing new changes nothing.

## Scan and keep for review

A sign-in that sees more than one section (a Group Commissioner's, say) may be offered other reports
and other choices. *Scan and keep for review* copies every report the sign-in is offered, works out
what a load would change, and keeps all of it on the server under the import folder (`scans/`).
Nothing is loaded. The page lists the scans kept and can remove each. They hold members' personal
details: remove a scan once it has been looked over.

## To decide

After a load, the page lists each place the two disagree about who is in a section, and each waits
for an answer:

- **Active in the tracker, not on the MyScouts list:** *They have left* (their record is kept and
  marked as left) or *Leave as it is*.
- **On the MyScouts list, not in the tracker:** *Add them* (a new member with their name and number;
  the rest is filled in on their page) or *Leave as it is*.
- **On the MyScouts list, not active in that section in the tracker:** open their page to put it
  right, or *Leave as it is*.

*Leave as it is* is remembered: the same difference is not asked again at the next load. One that
has gone away by the next load drops off the list by itself.
