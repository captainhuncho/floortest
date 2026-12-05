# 5 Dec 2026: restore drill on the nightly backup

## Build

- Run from `main` at `315fcf7f`. No code or production change in this drill.
- Drill script: `scripts/restore-drill.ts` as on `main` at that commit.

## What happened

1. Downloaded the nightly `db-2026-12-05T0330.json.gz.enc` (sealed 2026-12-05T03:30:24.601Z) to a scratch folder outside the repo.
   That copy has since been removed.
2. The owner typed `BACKUP_KEY` hidden in a local terminal; no agent saw the key, and it never appeared on screen, in chat or in logs.
3. The first run refused the backup: the key given was not the one the backup was sealed with. The owner checked the key's
   fingerprint against the backup, it reported a match, and the re-run passed.
4. The drill (`npx tsx scripts/restore-drill.ts <file>`) opened the backup and rebuilt it in a throwaway database. It never
   touched production or `./data`.

## Checks

| Check | Result |
|---|---|
| Nightly backup at 03:30 UTC exists | passed: `db-2026-12-05T0330`, sealed 2026-12-05T03:30:24.601Z |
| The owner's key opens a backup made by production | passed, on the second run after the key check |
| Restore drill, throwaway database | passed: 65 of 65 tables, 1,905 rows, every row count matches ("Backup from 2026-12-05T03:30:24.601Z restores cleanly") |
| Row counts, tables with rows | account_invites 1, account_log 388, account_members 1, admin_log 255, app_state 14, collections 9, contact_messages 5, events 197, file_digests 74, incidents 50, invites 33, outbox 403, passkeys 2, plans 3, preview_passes_used 1, scanner_budget 4, senders 21, site_content 1, site_content_versions 8, switches 7, terms_acceptances 16, terms_versions 1, track_comments 1, tracks 65, users 20, vault_copies 72, verification_proposals 5, visit_counts 244, waitlist 4 |
| Row counts, other tables | 0 in the backup, 0 restored |

## Status

- **Working:** the nightly backup is made on time and restores cleanly, all 65 tables with matching row counts.
- **Learned:** a wrong key fails safely with a clear message, and the fingerprint check shows which key a backup needs before
  anyone retries.
- **Not checked here:** the audio files in R2 and the vault (only their row counts are in the backup), and the Postgres practice
  restore (`scripts/restore-drill-pg.ts`).
- **Next drill:** due by 4 Jan 2027, or after the next schema change.

## Rollback

- Nothing to roll back: the drill only reads a backup.
