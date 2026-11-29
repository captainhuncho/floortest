# Release: #738, Queue hero card for the open track, direction D (25 Nov 2026)

The Queue now opens on one big card for the open track: tap the card to play or pause, swipe right to Keep and left
for Not for me (desktop: drag, or K / X). The list below stays, and live players are kept. 19 files, +781 −437, no
migrations, no new packages. The owner tried the hero card on the test link (combined there with review card option 1,
#691, which stays on `mobile-next` only and is not in this release) and said "ship it #738" in the Desk.

| Item | Value |
|---|---|
| PR | #738 (`build/queue-hero-card`) |
| Head | `6b42cccb` |
| Merge commit | `66e2c979` |
| Production deploy | `dpl_H34uGDn4jeV4fyFU3RsWotZgXBAJ`, ready |
| Rollback target | `dpl_Bgmz5pNPKDe1pDGhR4KY6bwDcs9H` (`32372921`, #735), the last live deploy before it |

## Checks
| Check | Commit | Result |
|---|---|---|
| CI: checks (runs `audit:prod`), CodeQL (Analyze), dependency-review, Vercel | `6b42cccb` | all green; GitHub CLEAN, not a draft |
| e2e (full) | `6b42cccb` | 134 passed, 0 failed, 1 skipped |
| Safety review | `6b42cccb` | cleared; diff matches `main...6b42cccb` (19 files, +781 −437) |
| Owner try | test link, `mobile-next` `3dc9d0a8` (hero card `1380ffa8` + option 1) | tried; ship words given for #738 alone |
| Health `/api/health`, `/`, `/login`, `/signup` | production | 200, 200, 200, 200 |

Not checked: real Safari on iOS, Reduce Motion, screen reader, landscape phone.

## After the merge
`main` merged into `mobile-next` as `045c53b4`; the test link is repointed to its preview (`dpl_EtaqRyD9DMfai986QP4zAebSZdCN`).

## Live versus unfinished
Live: the Queue hero card. Unfinished: review card option 1 (Info beside More, #691) is on the test link only and ships
as its own step; the device checks listed above.
