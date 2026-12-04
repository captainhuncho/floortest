# SEO foundation release review — 4 December 2026

## Recommendation

Ready for a preview review of the isolated SEO foundation. Do not merge or deploy to production without the owner's release instruction. Search Console's 0 indexed pages are an observed baseline, not proof that the local code repair has changed Google indexing; the local changes are not yet live.

## Scope reviewed

- Home description; unique pricing and trust descriptions; trust canonical.
- Organization and WebSite JSON-LD on the production public homepage, escaped before injection and bearing the request CSP nonce.
- No change to the sitemap's public-page whitelist, robots rules, noindex headers, private-link cache/referrer protections, or consent-gated analytics.
- Read-only Search Console baseline and the owner-approved sitemap submission: Success, 13 discovered pages.

## Verification

- Focused SEO and search-index tests: 9/9 passed.
- Typecheck: passed.
- Production build: passed, with 124 static pages generated.
- Permission checks: passed; 87 tables have row-level security on.
- Repository lint: 0 errors, 5 existing warnings in player code.
- Local response checks using an isolated temporary database: public homepage HTTP 200 with two nonce-matched JSON-LD scripts; ops `/trust` HTTP 404 with none; preview homepage HTTP 200 with none.
- `git diff --check`: passed.
- Full repository suite: 1325/1326 passed. The sole failure is `tests/email-normal.test.ts`, which scans an ignored local file at `src/app/api/admin/data/route.ts`. `.gitignore` line 3 (`data`) excludes that route from Git. The route was not changed by this assignment. Temporarily excluding that ignored file made the targeted test pass 2/2; it was restored immediately. A clean tracked-source run or a separate decision about that ignored route is needed before claiming a fully green suite.

## Remaining measurement work

Use [MEASUREMENT-PROPOSAL.md](MEASUREMENT-PROPOSAL.md) as a working two-stage conversion definition. The current first-party visit counts are aggregates and cannot be joined to a person-level conversion. Search Console should be checked after processing the submitted sitemap; no indexing outcome is promised. The next content cluster should be chosen from observed query demand once it exists.
