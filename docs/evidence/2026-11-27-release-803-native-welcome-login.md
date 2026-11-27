# Release 26–27 Nov 2026: native welcome story, Log in look, large text (#800, #801, #803) and scanner cron deploy

## What went live

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #800 | Native iPhone app: a welcome story before Log in (onboarding Phase 1, part 1). Native files only (BUILD, lane:standard) | `de984c8e` | `543c015c` | `dpl_7MajS6GCAHMzywaHj6HtvkMuzSKe` |
| #801 | Native app: Log in looks like the website's log-in page: crest and Beta tag, password show/hide, "Forgot your password?", "Have an invite? Sign up", Terms and Privacy open the website. 11 native files (BUILD, lane:standard) | `08bdb3d5` | `720af570` | `dpl_AsHogS1CpvqxijBtF6PVr2DyrtiD` |
| #803 | Native app: the welcome story and Log in hold up at the largest text sizes; at those sizes the story scrolls and moves on only by tap. Native files only (BUILD, lane:standard) | `9e5b9e0d` | `5b6b5d9b` | `dpl_2FniavfhqknSyGn56KNjJUiXTcyF` |

Also on main since the last report: #802, release report for #797, #799 and #792 (evidence only): head `47baa034`, merge `bbdb2480`, production deploy `dpl_5J8V4B3e3EYLhCqUResF44Tc5QUS`.

Owner words, typed in the Desk: "ship it #800"; "ship it #802"; "ship it #801"; "checked on my phone: welcome story at large text looks right"; "ship it #803".

## Checks

| Check | #800 | #801 | #803 |
|---|---|---|---|
| Safety | CLEAR on `de984c8e` | CLEAR on `08bdb3d5` (11 native files, Swift tests 30/30) | CLEAR on `9e5b9e0d`; one non-blocking VoiceOver P3 sent to BUILD |
| Hub | READY on `de984c8e` | READY on `08bdb3d5` | READY on `9e5b9e0d` |
| Swift tests | 27/27 | 30/30 | 30/30 (BUILD, after its iPhone SE check at the largest text size) |
| e2e | not needed: native files only, no web change | not needed: native files only | not needed: native files only |
| Owner phone check | the owner chose to ship without a further check | passed: Log in at normal size | first try on `457341cf` failed (welcome story at the largest text); BUILD fixed it (`3ffbc8f2`, then `9e5b9e0d` after two more cut-offs found on the SE); passed on `9e5b9e0d` |
| CI `checks` | passed | passed | passed |
| dependency-review, CodeQL Analyze | failed: the private-repo limit (board #98), not findings; named before the owner's word | same | same |
| Live health after merge | `/api/health`, `/`, `/login`, `/signup` all 200 | all 200 | all 200 |
| Safety merge check | VERIFIED: main `543c015c` = `6aa310c4` + `de984c8e`, tree `33a14fd8` matches merge-tree | VERIFIED: main `720af570` = `bbdb2480` + `08bdb3d5`, tree matches merge-tree | VERIFIED: main `5b6b5d9b` = `720af570` + `9e5b9e0d`, tree `12e6f5e4` matches merge-tree |

## Scanner deploy

The owner deployed the scanner Worker with `npx wrangler deploy` from `~/floortest/scanner/cloudflare` (mobile-next `21b898fc`, which holds the #799 merge `3eca24e3`).

- New Worker version `8cd3d64a-2615-4cbd-a2c3-ddf3ebc79767`, schedule `*/15 * * * *`. The container image did not change. The previous version was `fb813533`.
- Safety confirmed the source, the cron and the 3072 MiB memory in `wrangler.jsonc`, and that the scanner reads stopped. Not yet evidenced: a cron run stopping an idle container. Safety's hourly watch records the first awake-then-stopped pair after a real scan.

## What is live and what isn't

- On main: the welcome story, the Log in look and the large-text fix in the native app's code. No web page changed.
- Scanner `8cd3d64a` deployed; cron run not yet evidenced.
- Not in the store: the native app is an internal build on the owner's phone only ([goal.md](../goal.md)).

mobile-next: `13c114b0` (holds `5b6b5d9b` and the desktop List try-it `965acfa8`), preview `dpl_7KKnvYp8MS3Yh3EJ2aY3bQvBdBuV`, test link repointed.
Rollback target: production deploy `dpl_AsHogS1CpvqxijBtF6PVr2DyrtiD` (merge `720af570`, Vercel Instant Rollback) for #803 alone, or `dpl_DF1vEFyMZTzwT9p4ELK92pTrn5QD` (merge `6aa310c4`) for all three; or a revert PR.
