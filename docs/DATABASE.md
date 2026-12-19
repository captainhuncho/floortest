# FloorTest Database Guide

FloorTest uses PostgreSQL semantics in every environment. Local development uses embedded PGlite; deployed environments use PostgreSQL through `DATABASE_URL`, currently designed for a pooled serverless connection.

## Sources of truth

- Database client and query helpers: `src/lib/db/`
- Schema and migrations: `src/lib/db/migrations.ts`
- Explicit migration runner: `scripts/migrate.ts`
- Domain types: `src/lib/db/index.ts`
- Local data: `data/pg/`

Do not introduce Prisma or a second ORM. Do not hand-edit production tables outside an incident procedure or reviewed migration.

## Data model overview

The main relationships are:

- A `users` row represents a receiver account.
- A receiver owns collections, senders, tracks, events, settings and operational records.
- A sender belongs to a receiver; the same email may therefore have separate receiver-specific relationships.
- A collection groups submissions and may be the receiver's active destination.
- A release groups multiple tracks sent together while preserving per-track receipts and events.
- A track owns the metadata that points to a private storage object; the audio bytes do not live in PostgreSQL.
- Events provide receiver and sender lifecycle history.
- Sessions and sensitive tokens are stored as hashes where the flow requires reusable secrets.
- Share, team, stem, upload and deletion tables model bounded access and asynchronous file lifecycle work.
- `waitlist_declined` (migration 0162, board #176) holds a keyed HMAC (`APP_SECRET`) of each address that pressed "no thanks" on a waitlist invite; only the waitlist reads it, so it never blocks account or other email.
- `users.waitlist_joined_at`, `waitlist_invited_at` and `waitlist_source` (migration 0163, board #169) keep, for someone who signed up from the waitlist, when they joined it, when they were invited and where they came from (capped text), copied from their waitlist row in the sign-up transaction just before that row is deleted; not granted to `ft_person`, so only the server reads them (Admin Growth and Metrics, the person's data copy).
- `terms_versions` archives each Terms text by its hash; `terms_acceptances` records each tick (`kind` account or sender, always with an email) pointing at the archived text it accepted; an account's rows survive its deletion (`on delete set null`) and the nightly clean-up deletes them 6 years later, senders' 6 years after the tick.

Inspect the current migration file before relying on a field name; this guide describes responsibilities rather than freezing every column.

## Query rules

- Use the shared `q` interface and parameter placeholders.
- Parameterize all user-controlled values.
- Scope receiver-owned queries by `user_id` or use an established ownership helper.
- Authentication is not authorization. Query the resource through its owner or membership relationship.
- Use transactions for state transitions that must succeed or fail together.
- Lock or atomically claim rows when concurrent requests could both act.
- Make scheduled jobs, retries and webhook processing idempotent.
- Bound list queries and use stable ordering.
- Add an index only for a demonstrated query pattern or production plan; document why it exists.

## Migrations

- Append migrations; never reorder, rename or rewrite a migration that may have run.
- Give each migration a unique sequential identifier and a clear purpose.
- `tests/migrations-ids.test.ts` fails CI when a new migration reuses a 4-digit number or breaks the ascending order (two branches picked 0143 on 13 Nov). Agree the next free number with the other sessions before opening the PR. The three older clashes (0095, 0097, 0135) are already applied under their ids and stay as they are.
- Prefer backward-compatible expansion before code starts depending on a new column.
- Keep destructive changes separate and provide a recovery/rollback plan.
- A migration must tolerate the deployment model and advisory-lock strategy already used by FloorTest.
- Test against a clean local database and a realistic upgraded database.
- Run `npm run db:migrate` explicitly for verification. Only a database on your own computer migrates itself at first use; an online one only through a deploy ([operations.md](operations.md), Database markers).
- Record the migration in the commit message and the shipped item under Done in `docs/06-plan.md`.

## Time, state and identifiers

- Existing application timestamps are numeric epoch milliseconds unless a table explicitly establishes a different representation.
- Generate security-sensitive public tokens with cryptographically secure randomness.
- Store reusable authentication tokens as hashes; compare sensitive values safely.
- Do not expose sequential database identifiers as authorization.
- Keep enum-like product values centralized in code and validate them before persistence.

## Audio and object storage

PostgreSQL stores metadata and private object keys. Storage contains audio, stems, artwork, pending uploads and backups.

- Never make the bucket public.
- Create an upload record before granting a bounded direct-upload URL.
- Seal and validate the object before creating a usable track.
- Queue object deletion transactionally with database deletion so failures can be retried.
- Do not remove the only database reference to an object until its disposition is recorded.
- Database backup alone does not recover audio; object-storage recovery is a separate operational requirement.

## Retention and deletion

- Retention values in code, UI, Terms, Privacy, email and scheduled jobs must agree.
- Undecided, Not for me and kept tracks may have different retention behavior.
- Account or sender erasure includes relational data and every associated object.
- Use the durable storage-deletion queue for audio, stems, artwork, verification proof and pending uploads.
- Deletion routines must be idempotent and observable.
- `waitlist_declined` is deleted when that email creates an account (inside the sign-up transaction) and otherwise after 2 years by the nightly sweep (owner, 27 Nov); a privacy erasure leaves it, like `email_suppressions`, so the person's "no thanks" holds. Rotating `APP_SECRET` orphans its rows.
- A `waitlist` row is deleted when that email creates an account (inside the sign-up transaction) and otherwise 12 months after joining by the nightly sweep, which also removes any row for an email that already has an account (owner, 27 Nov; board #169).
- Backups need an expiry policy, restore procedure and documented treatment after privacy deletion.

## Connection and performance guidance

- Production Vercel/serverless traffic uses Neon's pooled connection string.
- Every table has row-level security on (the app connects as the owner, which RLS skips; any other role sees nothing). A new table's migration must enable it; `npm run check:perms` fails otherwise.
- `tracks.ops_reviewed_at` / `ops_reviewed_by` (migration `0121_track_ops_review`): when and by which ops staff member a track was reviewed and kept (Moderation → Keep). Written only by the ops action; the desk never selects them (its lists name their columns). `tracks` is granted to `ft_person` as a whole table, so the per-person role could read them on its own tracks; nothing in the app does.
- `verification_proposals` and `verification_proofs` (migration `0124_verification_proposals`): staff verification with reason and proof (owner, 1 Nov). `source` is `staff` or `own_request` (an approved request of their own, with its bio code and links). One pending proposal per account (partial unique index `verification_proposals_one_pending`); indexes for the waiting list (`verification_proposals_waiting`) and each account's history (`verification_proposals_user`). `user_id` cascades with the account, `proposer_id` and `decided_by` are set null when a staff account goes; proofs cascade with their proposal and their files are queued by `accountKeys` on account deletion. Proof keys are random (`verification/<uuid>`), never from a file name; `mime` is limited to PNG, JPEG, WebP and PDF and `size` to 10 MB by check constraints. RLS on, no policies or grants: the app's own connection only. Code: `src/lib/verification-proposals.ts`.
- Per-person policies for the role `ft_person` (migration `0097_person_rules`) on users, account_members, collections, tracks, senders, releases, events, stems, listens, track_comments, track_shortlist and held_replies: a person sees only rows on their own desk or a team desk they belong to (not one FloorTest has suspended, migration `0109`). It may also read, never change, the desk's share links, their recipients and requests, but only as the desk's owner or an admin on its team (`ft_desk_admin`, migrations `0119`, `0120`), the people who manage links: a member sees the collection, not who it's shared with. On `collection_links` every column but `token_hash`. On `users` it may read only the columns in `USER_COLUMNS` and change only its own profile fields (migration `0108`); `check:perms` fails if it can touch a column holding a sign-in secret. Code opts in with `asPerson` (`src/lib/db`); details in [02-technical.md](02-technical.md), Limits and guards. A table granted to `ft_person` needs a policy for it, and any plain sequence behind a table it may add rows to needs usage (`held_replies`, migration `0118`), or `check:perms` fails; column-by-column grants count as a grant.
- Do not create an unbounded connection per request.
- Avoid N+1 queries on track, sender and collection lists.
- Check query plans before adding indexes or denormalized counters.
- Watch connection count, slow queries, migration duration, table growth and scheduled-job duration.
- Load-test submission start/completion and dashboard concurrency before materially increasing beta access.

## Backups and recovery

- Required backup must succeed before destructive nightly retention work.
- Backups are private and encrypted when configured.
- Backup credentials should be isolated from ordinary browser-facing storage access.
- Expire every object older than the retention cutoff, not only the object from one exact date.
- Run restore drills against a non-production database and verify table counts and essential relationships.
- Record recovery point and recovery time expectations before calling the service production-ready.
- Production restore steps (what to reapply after a restore: deletions and sign-ins): [operations.md](operations.md), Backups and restore.
- Sign-in tables are never backed up (`SKIP` in `src/lib/backup.ts`), including `two_step_tickets` and `app_refresh_spent`; add any new session or one-time-code table there.

## Safe local work

`npm run seed` is destructive to local demo data and must refuse production services. Stop the local development server before reseeding PGlite because the embedded database is single-process.

Useful commands:

```bash
npm run db:migrate
npm run seed
npm test
npm run typecheck
```

Never paste production connection strings, row contents, sender emails, private messages or tokens into issues, logs or handoff documents.
