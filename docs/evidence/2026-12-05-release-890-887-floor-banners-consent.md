# Release 5 Dec 2026: new-track banners on the native Floor (#890) and source tracking waits for Accept (#887), with the sender receipt page (#888) and the #873 report release (#889)

## Build

Two merges to production on the owner's own "ship it" in the Desk: #890, then #887. #888 was merged outside the Desk
and kept on the owner's word; it has its own section below. #889 changed `docs/PROJECT_HANDOFF.md`, so it has a short
section too. This report is written afterwards from a branch off main `b6f486cd`.

## What shipped

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #890 | Native Floor: one new-track banner, collection counts, count chips on the catch-up rows and the Callout cover in its row. A track stays new until it's played: `GET /api/v1/queue` gains a `played` yes/no from the server's played time (owner, 4 Dec, typed in BUILD: "1, make new tracks stay new until played"). Ownership check unchanged (BUILD) | `50debcaf` | `315fcf7f` | `dpl_8SZpG5sVz8DVgRitEjsdNCLNwTjz` |
| #887 | The remembered visitor source (`floortest-source` in sessionStorage, `SourceField`) is written only after Accept on the cookie banner. Before a choice, or after Not now, nothing is stored and forms send an empty source (owner's pick "1, make the source tracking wait for Accept", 4 Dec) (BACKEND) | `e3d76d93` | `b6f486cd` | `dpl_SjUK6JgdbzuMBdJ5g2hiX7qDihcK` |

## Checks

### #890

| Check | Result |
|---|---|
| Safety | passed: CLEAR on `50debcaf`, confirmed directly with the Desk. Earlier heads `7d8e9387` and `8de0d8aa` were voided by new commits |
| Hub | passed: READY on `50debcaf` |
| CI `checks` | passed on `50debcaf` (4m29s); Vercel passed |
| Unit tests | passed: npm test 1330/1330; typecheck, lint (0 errors), check:perms, audit:prod clean (BUILD) |
| Swift tests | passed: 227/227 (BUILD) |
| e2e | passed after one fix: the full run on `8de0d8aa` had 140 passed, 1 failed, 1 skipped (the standing ops-overview skip). The failure was `e2e/api-v1.spec.ts:152`, whose exact key list lacked the new `played` field. `50debcaf` added it (one test line, the only change from `8de0d8aa`), and `e2e/api-v1.spec.ts` then passed 6/6. Safety agreed the two runs count together |
| Owner try | passed: "banners look good on my phone" (iPhone 13, device build `d3dd5150`, same app code as `50debcaf`), typed in the hub. An earlier try at `7d8e9387` ("banners look good") came before the played-time change |
| Live health | passed: `/`, `/api/health`, `/login` and `/signup` returned 200; `/api/v1/queue` without a token returned 401 (Safety) |
| Safety merge check | passed: merge `315fcf7f` has parents `a597ccda` and `50debcaf`; its tree `cd6ed445` equals the merge-tree of the two. mobile-next merge `0f54fc5a` has parents `93f46a30` and `315fcf7f`, tree equals the merge-tree, preview `dpl_FUwR1B73F6kBJhnKM4FrH55qYbt5` |

### #887

| Check | Result |
|---|---|
| Safety | passed: CLEAR on `e3d76d93`, confirmed directly with the Desk (same patch as the cleared `aedf711d`, tree equals the merge-tree) |
| Hub | passed: READY on `e3d76d93` |
| CI `checks` | passed on `e3d76d93`; Vercel passed |
| Unit tests | passed: npm test 1335/1335; typecheck, lint, check:perms, audit:prod pass (BACKEND) |
| e2e | passed: 145 passed, 1 skipped (the standing ops-overview skip), 0 failed, 17.7 min, on `e3d76d93`, including both `source-consent.spec` tests |
| Consent, local | passed: on `/` and `/privacy`, no third-party requests before a choice or after Not now plus a reload; after Accept the only host was `va.vercel-scripts.com` (BACKEND) |
| Consent, live | passed (Safety, fresh in-app browser): home with utm tags shows the banner, no `ft_consent` cookie, no `floortest-source` in session or local storage, 0 third-party requests. After Not now, `/signup` with `utm_source` and `gclid`: still no `floortest-source`, 0 third-party requests, and the signup draft holds no utm or gclid. The Accept path was not clicked live (the owner's consent to give); it's covered by the e2e on the cleared head |
| Consent, live Accept path | passed (BACKEND, on production `ed980043`, which includes #887, with test utm tags): after an earlier Not now, nothing stored and no third-party requests; on a fresh visit before a choice, the banner shows and nothing is stored; after Accept, the source is stored and carried across `/pricing` and back to `/`, filling both hidden source fields. No form was submitted. BACKEND then reset its browser to Not now and cleared the stored source; one test Accept pageview may show in analytics |
| Owner try | not needed: privacy fix, nothing visible beyond the banner flow |
| Live health | passed: `/`, `/api/health`, `/login` and `/signup` returned 200 (Safety) |
| Safety merge check | passed: merge `b6f486cd` has parents `315fcf7f` and `e3d76d93`; its tree `0acc6858` equals the merge-tree. mobile-next merge `2883630d` has parents `0f54fc5a` and `b6f486cd`, tree `8b2f1955` equals the merge-tree, preview `dpl_5WEkBCFtvqqKpikf6PEbpGVfssBx` READY and aliased |

Known effect: forms from visitors who never press Accept now send an empty source, so the source counts in Ops will dip.

## #888: sender receipt page, merged outside the Desk

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #888 | The public page `/after-you-send-a-track` for senders, with copy edits (`dc8576e8`, "Clarify sender receipt claims before release"), plus search-index, site and plan entries and SEO docs (Codex) | `dc8576e8` | `a597ccda` | `dpl_9C4Xg5wG2TK4dgvrW9y8U5oos41B` |

- Merged on GitHub at 20:56:19Z on 4 Dec under the owner's account, without the Desk, a lane label or a Safety clear beforehand. The owner chose to keep it in the Desk ("1, keep the sender page and merge main into the test branch").
- Safety, after the merge: no security finding (the page reviewed earlier at `6477e027` plus copy edits). Deploy READY, alias correct, 5 routes 200 including `/after-you-send-a-track`.
- mobile-next: main was merged in outside the Desk too, as `a74ad12e` (20:58:52Z) and `93f46a30` (21:02:49Z), likely Codex, against rule 19. Safety checked both: only main and the old mobile-next tips came in; conflicts in docs and two page files were resolved by hand, and the `src` result equals main's. Preview `dpl_C25EBi3xUarGM8HpSBwjk1uScvek`. The Desk pushed nothing for #888.
- CI `checks`, e2e and the owner's try were not run before the merge.

Rollback: revert PR, or Vercel Instant Rollback to `dpl_8Yox4bH9TCGHrfP8tBbCksBJsErc` (main `28372d70`).

## #889: release report for #873 and #885

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #889 | The #873 and #885 release report (`docs/evidence/2026-12-04-release-873-native-floor-catch-up.md`) and the "What is live" update in `docs/PROJECT_HANDOFF.md` | `cb8e60cb` | `28372d70` | `dpl_8Yox4bH9TCGHrfP8tBbCksBJsErc` |

Shipped on the owner's "ship it 889" in the Desk. Docs only: CI `checks` not run by design (path-ignored), no e2e. Safety verified the merge, live health and mobile-next `2c454cf2` (preview `dpl_GMiGXEg1TJybW4eWKjaKrxgaBU9w`).

## Status

- On main: the new-track banners in the native app (reaching the owner's devices with the next internal build), source tracking after Accept on the website, and the sender receipt page.
- mobile-next: `2883630d`, holding main `b6f486cd`.
- Next: the Floor link card and week summary (#891; the owner tried it and said it's good) needs main `b6f486cd` merged in, CI on the new head and a Safety re-clear. The restore drill evidence (#897) has main merged in and Safety's re-clear at `92ef5cf2`. The smoke script (#896) has main merged in at `e8255497`, with BACKEND's yes (Safety wrote it, so BACKEND clears it).

## Rollback

- #887: revert PR, or Vercel Instant Rollback to `dpl_8SZpG5sVz8DVgRitEjsdNCLNwTjz` (main `315fcf7f`).
- #890: revert PR, or Vercel Instant Rollback to `dpl_9C4Xg5wG2TK4dgvrW9y8U5oos41B` (main `a597ccda`). The `played` field is additive; older app builds ignore it.
- No migrations.
