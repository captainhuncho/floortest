# Release 4 Dec 2026: SEO foundation and receiver workflow (#882)

## Build

One merge to production, recorded after the fact. It was not shipped through the Desk: no Desk ready line, no Safety clear before the merge, no lane label. The owner confirmed afterwards, in the hub, that he merged it and wants it kept ("Me, keep it"). This report is written from a branch off main `298dd119`.

## What shipped

| PR | What | Head | Merge | Production deploy |
|---|---|---|---|---|
| #882 | SEO foundation and receiver workflow: a new `/receive-new-music` page, page descriptions and canonical links on the public and legal pages (metadata only, no change to legal wording), a JSON-LD component (`PublicStructuredData`), sitemap and search-index updates, a source field that remembers where a visitor came from (`SourceField`, also added to `LegalPage`), an Ops search-acquisition section on `/admin/metrics`, and SEO docs under `docs/seo/` | `221488a3` | `00aa1af4` (2026-12-04 15:52:16Z) | `dpl_4DSGw3vRk5nLw1VUKZcrbhw5CVZ5` |

Merged on GitHub under `captainhuncho`. Owner's word, given in the hub after the merge: "Me, keep it".

## Checks

| Check | Result |
|---|---|
| CI `checks` | passed on `221488a3`. CodeQL Analyze and dependency-review skipped |
| Tests in the PR | `tests/seo-foundation.test.ts`, `tests/seo-conversions.test.ts` (run as part of `checks`) |
| Safety | no clear before the merge. Safety's content review afterwards found no security defect |
| Hub READY | none before the merge |
| e2e | not on record |
| Owner try | not on record; the owner merged it himself |
| Legal pages | `privacy`, `terms`, `cookies`, `contact`, `content-rules`, `law-enforcement`, `licenses`, `privacy-choices`, `security`, `takedown`, `trust`: each gains a `description` and a canonical link in `metadata`. No legal wording changed. `LegalPage` now renders `RememberSource` |
| Migrations | none (`src/lib/db/migrations.ts` unchanged) |
| Live health | `/`, `/api/health`, `/login` and `/signup` returned 200 on the next deploy (`dpl_GjBzDdzjsjq3GZJQC9C9BrrJBFsr`, main `7a4eff39`, which holds #882; Safety) |

## mobile-next

A session other than the Desk merged main into mobile-next 27 seconds after the merge (`9f0c1b57`, 15:52:43Z) and pushed three doc commits after it (`53baa771`, `e5d8b325`, `2ff6de32`). That breaks the "only the Desk merges main into mobile-next" rule. The content matches the reviewed SEO diff plus docs (Safety). The Desk's next mobile-next merge, `faac74ba`, sits on top of `2ff6de32`.

## Status

- Live on floortest.app: everything above.
- Release report #880 (merge `7a4eff39`) is evidence only and is listed here under the 28 Oct rule.
- Not covered here: "Clarify Ops search acquisition metrics" (#883, head `cca99330`, merge `298dd119`, 16:46:31Z), which also merged without the Desk. It needs its own report.

## Rollback

- Vercel Instant Rollback to `6095983f`'s production deploy removes #882 (and the #880 report, evidence only). #883 sits on top: rolling back past it removes that too.
- Better: a revert PR for #882 alone.
- No migrations.

## Next

Safety review and a report for #883. Every merge to main goes through the Desk again.
