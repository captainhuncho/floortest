# Qualified organic conversion — working definition

Updated 4 December 2026. This is the working definition for the SEO assignment. The restricted Ops → Beta metrics page now implements grouped counts for the two stages; no production result is claimed until release and inspection. The owner can revise the definition before reporting or release.

## Primary event

A **qualified receiver conversion** is either (a) a new, valid invite request submitted through the website, or (b) a new receiver account that claims a FloorTest link. Count once per email/account in the reporting period. Segment by receiver role (DJ, label/A&R, radio, curator, or other when available) and keep invite requests and claimed links as separate stages so they are not summed as distinct people.

A submitted form is not automatically qualified if it is a duplicate, rejected by validation, or clearly a sender-only request. The existing waitlist insert ignores duplicate emails; signup has its own account and source fields. For this SEO report, exclude the explicit Artist / producer waitlist role from receiver invite counts; classify Other or missing role as unknown rather than assuming it is a receiver. Existing accounts with receiver types DJ, Producer / DJ, A&R, Label, Radio or Curator count as claimed-link conversions; Artist and unclassified Music professional remain separate until reviewed. Historical waitlist roles that were lost when a person signed up are unknown.

## Organic attribution

Working first-touch rule: classify a conversion as likely organic search only when the stored, first-touch form source is a recognized search-engine referrer. A paid click marker is saved as a paid category without storing its value; UTM-only strings are treated as ambiguous, including ones that say “organic”. Use the captured source on the invite/signup record; report "unknown" when it is empty or ambiguous. Keep a separate Search Console view for non-brand search clicks and impressions, which are aggregate search metrics, not identified conversions.

The current implementation stores consent-gated visits as daily aggregate counts with page and source, and forms record a first-touch source separately. Public reading and pricing pages now preserve the source through the existing session-scoped source field before a visitor follows a link to the invite form. These datasets cannot be joined into a person-level visit-to-conversion rate. Do not divide organic conversions by aggregate organic visits as though the two populations have the same consent and identity coverage. A future attribution change needs a privacy and consent decision before adding persistent identifiers or cross-session tracking.

The new Metrics acquisition slice on `mobile-next` counts **search landing sessions** from the first consented visit in a browser tab. A non-identifying `sessionStorage` flag prevents reloads from adding another landing; no visitor token or cross-session identifier is sent or stored. New visit sources retain `ref:` versus `utm:` provenance, so only recognized search referrers count as search landings. Older unprefixed daily aggregates stay unclassified. The selected period uses whole UTC day buckets for visits, whereas form actions use exact timestamps; they must not be treated as a matched funnel. Google Search Console clicks remain a separate metric and are not unique people.

## Baseline report

The Ops report shows grouped qualified, likely organic, unknown-role and unknown-source counts without exposing a person-level visit join. Historical waitlist requests that became accounts have no retained waitlist role, so they remain unknown for invite qualification. A search referrer is a heuristic; a paid visit with stripped campaign markers could still look organic. For the working report, present: Search Console impressions/clicks and indexed pages; count of new invite requests by recorded source and role; count of claimed links by recorded signup source and role; unknown-source share; and a plain caveat that attribution is first-touch self-reported browser context, not a verified click-to-account chain.
