# Release: #747, invite-only claim link, plus #746 (25 Nov 2026)

While sign-up is invite-only, the sign-up buttons and the phone claim bar now lead to the waitlist instead of a sign-up
form that would refuse people. Built by Build (`build/claim-link-invite`). No migrations, no new packages. The owner
tried it on the test link and said "ship it #747" in the Desk.

This report also covers #746 (in-house Web Vitals), whose own report was held back to save a deploy during the
Vercel throttle (board #61).

| Item | Value |
|---|---|
| PR | #747 (`build/claim-link-invite`) |
| Head | `1b19bc9d` (`4e67cd95` plus a test-only commit) |
| Merge commit | `a1f55993` |
| Production deploy | `dpl_F5zJB94ySSgcNkbCqMbrti2w1h6g`, ready (not throttled) |
| Rollback target | `dpl_HzV1XwFDfNUZDWjeVBxfbRieSQWy` (`74ee88ac`, #746), the last live deploy before it |

## Checks
| Check | Commit | Result |
|---|---|---|
| CI: checks (runs `audit:prod`), CodeQL (Analyze), dependency-review, Vercel | `1b19bc9d` | all 6 green; GitHub CLEAN, not a draft |
| e2e, full suite | `4e67cd95` (same app code as the head) | 135 passed, 1 skipped |
| e2e, invite-only and claim-link specs | `1b19bc9d` | 3/3 and 1/1 passed |
| Safety review | `1b19bc9d` | cleared |
| Health `/api/health`, `/`, `/login`, `/signup` | production | 200, 200, 200, 200 |

## After the merge
`main` merged into `mobile-next` as `3cc9837e`; the test link is repointed to its preview
(`dpl_Gb9UFT9c8F48N3xAgiwgoQNSoVxx`).

## Other releases since the last code report
- #746, measure Google's Web Vitals in-house (web-vitals 6.2.3): merge `74ee88ac`, deploy
  `dpl_HzV1XwFDfNUZDWjeVBxfbRieSQWy`, health 200 on all four routes. Its deploy also carried #745 (report for #742),
  whose own production deploy was throttled.

## Live versus unfinished
Live: invite-only sign-up buttons and claim bar lead to the waitlist; in-house Web Vitals (#746).
Unfinished: sign-up stays closed (waitlist on) until the owner opens it.
