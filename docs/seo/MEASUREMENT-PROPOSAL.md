# Qualified organic conversion — working definition

Updated 4 December 2026. This is the working definition for the SEO assignment. It is not an observed result or a product rule. The owner can revise it before reporting or release.

## Primary event

A **qualified receiver conversion** is either (a) a new, valid invite request submitted through the website, or (b) a new receiver account that claims a FloorTest link. Count once per email/account in the reporting period. Segment by receiver role (DJ, label/A&R, radio, curator, or other when available) and keep invite requests and claimed links as separate stages so they are not summed as distinct people.

A submitted form is not automatically qualified if it is a duplicate, rejected by validation, or clearly a sender-only request. The existing waitlist insert ignores duplicate emails; signup has its own account and source fields. For this SEO report, exclude the explicit Artist / producer waitlist role from receiver invite counts; classify Other or missing role as unknown rather than assuming it is a receiver. Existing accounts with receiver types DJ, Producer / DJ, A&R, Label, Radio or Curator count as claimed-link conversions; Artist and unclassified Music professional remain separate until reviewed. Historical waitlist roles that were lost when a person signed up are unknown.

## Organic attribution

Working first-touch rule: classify a conversion as organic search only when the stored, first-touch form source is a recognized search-engine referrer and no paid UTM marker overrides it. Use the captured source on the invite/signup record; report "unknown" when it is empty or ambiguous. Keep a separate Search Console view for non-brand search clicks and impressions, which are aggregate search metrics, not identified conversions.

The current implementation stores consent-gated visits as daily aggregate counts with page and source, and forms record a first-touch source separately. These datasets cannot be joined into a person-level visit-to-conversion rate. Do not divide organic conversions by aggregate organic visits as though the two populations have the same consent and identity coverage. A future attribution change needs a privacy and consent decision before adding persistent identifiers or cross-session tracking.

## Baseline report

For the working report, present: Search Console impressions/clicks and indexed pages; count of new invite requests by recorded source and role; count of claimed links by recorded signup source and role; unknown-source share; and a plain caveat that attribution is first-touch self-reported browser context, not a verified click-to-account chain.
