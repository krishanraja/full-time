# The nightly match import repairs itself once the data plan is paid

Status: The code is written and tested with made-up replies, and is not deployed. The match-data service (API-Football) still refuses this season, because its account is on the free plan. When that account is paid, the nightly import will ask again after a timeout, a dropped connection or a server error, and will fetch the match days missed since 20 October by itself, oldest first and at most five a night. It says how many days it expected, read, was refused and found empty. Fetching an old day never makes, publishes or announces a show and never calls a model or a voice service; a test holds this. The season now follows the date, so 1 July 2027 needs no edit.

Next: Krish decides whether to renew the API-Football plan (docs/28-match-data-access.md). The first nightly receipt after that with no refusal is the proof. The rehearsal against a local database (`tests/ingest-cycle.local.ts`) was updated but not run, because this machine had no database.

North Star check (2026-12-28): holds. This moves no listener by itself; it removes one thing that stops a new show.
