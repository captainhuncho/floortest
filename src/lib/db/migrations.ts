/**
 * Ordered Postgres migrations. Append new ones; never edit an applied one.
 * Timestamps are epoch milliseconds (bigint) throughout.
 */
export const MIGRATIONS: { id: string; sql: string }[] = [
  {
    id: "0001_init",
    sql: `
create table users (
  id bigint generated always as identity primary key,
  email text not null unique,
  password_hash text not null,
  name text not null,
  handle text not null unique,
  plan text not null default 'free',
  active_collection_id bigint,
  role_line text not null default '',
  cover_key text,
  page_style text not null default 'classic' check (page_style in ('classic', 'stage')),
  notifications_seen_at bigint,
  notify_submissions text not null default 'digest' check (notify_submissions in ('instant', 'digest', 'off')),
  digest_hour int not null default 9,
  quiet_start int,
  quiet_end int,
  notify_alerts int not null default 1,
  tz text not null default 'UTC',
  last_digest_at bigint,
  alert_full_sent_at bigint,
  referral_code text unique,
  referred_by bigint references users(id) on delete set null,
  referral_rewarded_at bigint,
  bonus_songs int not null default 0,
  paused_at bigint,
  pause_until bigint,
  pause_message text not null default '',
  created_at bigint not null
);

create table sessions (
  token_hash text primary key,
  user_id bigint not null references users(id) on delete cascade,
  expires_at bigint not null,
  created_at bigint not null
);
create index sessions_user on sessions(user_id);

create table password_resets (
  token_hash text primary key,
  user_id bigint not null references users(id) on delete cascade,
  expires_at bigint not null,
  used_at bigint,
  created_at bigint not null
);

create table collections (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  name text not null,
  created_at bigint not null,
  closes_at bigint,
  brief_wanted text not null default '',
  bpm_min int,
  bpm_max int,
  brief_note text not null default '',
  genres text not null default ''
);
create index collections_user on collections(user_id);
alter table users add constraint users_active_collection_fk
  foreign key (active_collection_id) references collections(id) on delete set null;

create table senders (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  email text not null,
  name text not null,
  created_at bigint not null,
  verified_at bigint,
  verify_token text unique,
  blocked_at bigint,
  unique (user_id, email)
);

create table tracks (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  collection_id bigint references collections(id) on delete set null,
  sender_id bigint not null references senders(id) on delete cascade,
  token text not null unique,
  title text not null,
  artist text not null,
  message text not null default '',
  release_status text not null default '',
  mix_status text not null default '',
  genre text not null default '',
  file_key text,
  original_name text not null,
  mime text not null,
  size bigint not null,
  duration double precision,
  bpm double precision,
  peaks text,
  played_at bigint,
  downloaded_at bigint,
  decision text check (decision in ('kept', 'passed')),
  decided_at bigint,
  replied_at bigint,
  receiver_notified_at bigint,
  deleted_at bigint,
  created_at bigint not null
);
create index tracks_user_live on tracks(user_id, deleted_at, created_at);
create index tracks_sender on tracks(sender_id);
create index tracks_collection on tracks(collection_id);

create table events (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  sender_id bigint not null references senders(id) on delete cascade,
  track_id bigint references tracks(id) on delete set null,
  type text not null,
  detail text not null default '',
  created_at bigint not null
);
create index events_user on events(user_id, created_at desc);
create index events_sender on events(sender_id, created_at);

create table outbox (
  id bigint generated always as identity primary key,
  user_id bigint references users(id) on delete cascade,
  to_email text not null,
  subject text not null,
  body text not null,
  status text not null,
  audience text not null default 'sender',
  created_at bigint not null
);
create index outbox_user on outbox(user_id, audience, created_at desc);

-- Sliding-window rate limits (uploads per IP/email, logins, contact form, resets).
create table rate_events (
  id bigint generated always as identity primary key,
  bucket text not null,
  key text not null,
  created_at bigint not null
);
create index rate_events_lookup on rate_events(bucket, key, created_at);

-- Direct-to-storage uploads that have been authorised but not yet completed.
create table uploads (
  id text primary key,
  receiver_id bigint not null references users(id) on delete cascade,
  file_key text not null,
  ext text not null,
  size bigint not null,
  meta text not null,
  ip text not null,
  created_at bigint not null
);
`,
  },
  {
    // Hosted Postgres (e.g. Supabase) may expose the public schema through an HTTP API with a
    // public key. FloorTest never uses that API, so lock every table: with RLS on and no policies,
    // API roles see nothing. The app connects as the table owner, which RLS doesn't restrict.
    id: "0002_lock_public_api",
    sql: `
alter table users enable row level security;
alter table sessions enable row level security;
alter table password_resets enable row level security;
alter table collections enable row level security;
alter table senders enable row level security;
alter table tracks enable row level security;
alter table events enable row level security;
alter table outbox enable row level security;
alter table rate_events enable row level security;
alter table uploads enable row level security;
alter table schema_migrations enable row level security;
`,
  },
  {
    // What the account holder did, for their own audit trail. Separate from desk events, which
    // are mostly about senders and tracks and can't carry account-level actions.
    id: "0003_account_log",
    sql: `
create table account_log (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  action text not null,
  detail text not null default '',
  track_id bigint references tracks(id) on delete set null,
  created_at bigint not null
);
create index account_log_user on account_log(user_id, created_at desc);
alter table account_log enable row level security;
`,
  },
  {
    // Prepare for set works in batches: clearing takes kept tracks off the page without un-keeping them.
    id: "0004_set_cleared",
    sql: `
alter table tracks add column set_cleared_at bigint;
`,
  },
  {
    id: "0005_invite_code",
    sql: `
alter table users add column invite_code text;
create index users_invite_code on users(invite_code);
`,
  },
  {
    // Account security: verified receiver emails, optional authenticator-app sign-in, sign-in alerts.
    // Accounts created before this are treated as verified.
    id: "0006_account_security",
    sql: `
alter table users add column email_verified_at bigint;
update users set email_verified_at = created_at;
alter table users add column email_verify_token text unique;
alter table users add column totp_secret text;
alter table users add column totp_enabled_at bigint;
alter table users add column totp_last_step bigint;
alter table users add column recovery_codes text not null default '[]';
alter table users add column signin_alerts int not null default 1;
`,
  },
  {
    // Platform admin: suspensions, invite codes managed in-app, and a log of every admin action.
    id: "0007_admin",
    sql: `
alter table users add column suspended_at bigint;
alter table users add column suspended_reason text not null default '';
create table invites (
  code text primary key,
  max_uses int not null default 25,
  note text not null default '',
  created_at bigint not null,
  revoked_at bigint
);
create table admin_log (
  id bigint generated always as identity primary key,
  admin_id bigint references users(id) on delete set null,
  action text not null,
  target text not null default '',
  detail text not null default '',
  created_at bigint not null
);
create index admin_log_time on admin_log(created_at desc);
alter table invites enable row level security;
alter table admin_log enable row level security;
`,
  },
  {
    // Support tools: a contact inbox and a feed of things that went wrong.
    id: "0008_support",
    sql: `
create table contact_messages (
  id bigint generated always as identity primary key,
  user_id bigint references users(id) on delete set null,
  name text not null,
  email text not null,
  topic text not null,
  message text not null,
  handled_at bigint,
  created_at bigint not null
);
create index contact_messages_time on contact_messages(created_at desc);
create table incidents (
  id bigint generated always as identity primary key,
  kind text not null,
  message text not null,
  detail text not null default '',
  path text not null default '',
  created_at bigint not null
);
create index incidents_time on incidents(created_at desc);
alter table contact_messages enable row level security;
alter table incidents enable row level security;
`,
  },
  {
    // Personal invites: a single-use code tied to one email address.
    id: "0009_invite_email",
    sql: `
alter table invites add column email text;
alter table invites add column sent_at bigint;
create index invites_email on invites(email);
`,
  },
  {
    // Beta features: waitlist, onboarding checklist, reply templates, "played it out".
    id: "0010_beta_features",
    sql: `
create table waitlist (
  id bigint generated always as identity primary key,
  email text not null unique,
  name text not null default '',
  role text not null default '',
  link text not null default '',
  note text not null default '',
  invited_at bigint,
  created_at bigint not null
);
alter table waitlist enable row level security;
alter table users add column onboarding_dismissed_at bigint;
alter table users add column reply_templates text not null default '[]';
alter table tracks add column played_out_at bigint;
alter table tracks add column played_out_note text not null default '';
`,
  },
  {
    // Duplicate flags, 14-day follow-up nudges, and small app-wide state (e.g. last admin digest).
    id: "0011_standby_batch",
    sql: `
alter table tracks add column duplicate_of bigint references tracks(id) on delete set null;
alter table tracks add column nudged_at bigint;
create table app_state (
  key text primary key,
  value text not null,
  updated_at bigint not null
);
alter table app_state enable row level security;
`,
  },
  {
    // Light identity verification (profile links + a code in a bio, reviewed by staff) and
    // link names that can't be claimed without staff approval.
    id: "0012_identity",
    sql: `
alter table users add column identity_status text not null default 'none' check (identity_status in ('none', 'pending', 'verified', 'rejected'));
alter table users add column identity_code text;
alter table users add column identity_links text not null default '[]';
alter table users add column identity_note text not null default '';
alter table users add column identity_submitted_at bigint;
alter table users add column identity_verified_at bigint;
create table protected_names (
  handle text primary key,
  note text not null default '',
  created_at bigint not null
);
alter table protected_names enable row level security;
`,
  },
  {
    // Receivers can send music too, from their account: the sender row remembers which account it was.
    id: "0013_account_sends",
    sql: `
alter table senders add column account_id bigint references users(id) on delete set null;
create index senders_account on senders(account_id);
`,
  },
  {
    // Repair two placeholder values that escaped into Maxwell's beta receiver page.
    // The exact predicates make this a no-op for every other account and collection.
    id: "0014_maxwell_public_page_repair",
    sql: `
update users set role_line = 'DJ / Performer' where handle = 'maxwell' and role_line = 'MA?';
update collections set name = 'Afterlife'
where name = 'MA?' and user_id = (select id from users where handle = 'maxwell');
`,
  },
  {
    // The link name someone typed on the home page before joining the waitlist. Not reserved: a hint for their invite.
    id: "0015_waitlist_handle",
    sql: `
alter table waitlist add column handle text not null default '';
`,
  },
  {
    // Storage heads-up at 80%, a warning before auto-deletion, and opt-in product news.
    id: "0016_storage_and_product_notices",
    sql: `
alter table users add column alert_80_sent_at bigint;
alter table users add column notify_product int not null default 0;
alter table tracks add column expiry_warned_at bigint;
`,
  },
  {
    // "Clear all" in the bell hides everything before this moment.
    id: "0017_notifications_cleared",
    sql: `
alter table users add column notifications_cleared_at bigint;
`,
  },
  {
    // Receivers can ask for stems; senders upload them to the track from their receipt page.
    id: "0018_stems",
    sql: `
alter table tracks add column stems_requested_at bigint;
create table stems (
  id bigint generated always as identity primary key,
  track_id bigint not null references tracks(id) on delete cascade,
  file_key text not null,
  name text not null,
  mime text not null,
  size bigint not null,
  created_at bigint not null
);
create index stems_track on stems(track_id);
alter table stems enable row level security;
`,
  },
  {
    // Sharing with colleagues: a collection can allow it; each track remembers whether it was allowed when it was sent.
    id: "0019_sharing",
    sql: `
alter table collections add column allow_sharing int not null default 0;
alter table tracks add column share_ok int not null default 0;
create table track_shares (
  id bigint generated always as identity primary key,
  track_id bigint not null references tracks(id) on delete cascade,
  token text not null unique,
  created_at bigint not null,
  expires_at bigint not null,
  revoked_at bigint,
  plays int not null default 0
);
create index track_shares_track on track_shares(track_id);
alter table track_shares enable row level security;
`,
  },
  {
    // Set prep on kept tracks: an energy rating (1–5) and labelled cue points, exported to Rekordbox.
    id: "0020_cues_energy",
    sql: `
alter table tracks add column energy int check (energy between 1 and 5);
alter table tracks add column cues text not null default '[]';
`,
  },
  {
    // Colleague downloads from share links (paid plans only).
    id: "0021_share_downloads",
    sql: `
alter table track_shares add column downloads int not null default 0;
`,
  },
  {
    // Share downloads are fixed by the receiver's plan when the track was sent; colleagues sign in, and access is logged per account.
    id: "0022_share_accounts",
    sql: `
alter table tracks add column share_download int not null default 0;
create table share_access (
  id bigint generated always as identity primary key,
  share_id bigint not null references track_shares(id) on delete cascade,
  user_id bigint not null references users(id) on delete cascade,
  kind text not null check (kind in ('play', 'download')),
  created_at bigint not null
);
create index share_access_share on share_access(share_id);
alter table share_access enable row level security;
`,
  },
  {
    // A receiver asks the artist, per track, to share it with a non-commercial partner (playing and promotion only).
    id: "0023_share_requests",
    sql: `
create table share_requests (
  id bigint generated always as identity primary key,
  track_id bigint not null references tracks(id) on delete cascade,
  note text not null default '',
  downloads int not null default 0,
  status text not null default 'pending' check (status in ('pending', 'allowed', 'declined')),
  created_at bigint not null,
  decided_at bigint
);
create index share_requests_track on share_requests(track_id);
alter table share_requests enable row level security;
`,
  },
  {
    // An artist's Allow has a cancel window; a cancelled consent is kept for the record.
    id: "0024_share_consent_cancel",
    sql: `
alter table share_requests drop constraint if exists share_requests_status_check;
alter table share_requests add constraint share_requests_status_check check (status in ('pending', 'allowed', 'declined', 'cancelled'));
`,
  },
{
    // Platform-wide sender blocks (one address or a whole domain), and copyright takedown cases.
    id: "0025_blocks_takedowns",
    sql: `
create table platform_blocks (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('email', 'domain')),
  value text not null unique,
  reason text not null default '',
  admin_id bigint references users(id) on delete set null,
  created_at bigint not null
);
alter table platform_blocks enable row level security;
create table takedowns (
  id bigint generated always as identity primary key,
  track_id bigint references tracks(id) on delete set null,
  track_label text not null default '',
  claimant text not null,
  claimant_email text not null,
  basis text not null default '',
  status text not null default 'open' check (status in ('open', 'removed', 'rejected')),
  notes text not null default '',
  admin_id bigint references users(id) on delete set null,
  created_at bigint not null,
  decided_at bigint
);
create index takedowns_status on takedowns(status);
alter table takedowns enable row level security;
`,
  },
{
    // Every suspension and restore on an account, kept as history (the users row only holds the current state).
    id: "0026_account_actions",
    sql: `
create table account_actions (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  kind text not null check (kind in ('suspended', 'unsuspended')),
  reason text not null default '',
  admin_id bigint references users(id) on delete set null,
  created_at bigint not null
);
create index account_actions_user on account_actions(user_id, created_at desc);
alter table account_actions enable row level security;
`,
  },
{
    // Announcements to users (bell, optional email), and admin feature switches.
    id: "0027_announcements_switches",
    sql: `
create table announcements (
  id bigint generated always as identity primary key,
  title text not null,
  body text not null default '',
  href text not null default '',
  audience text not null default 'all' check (audience in ('all', 'free', 'pro', 'team')),
  emailed int not null default 0,
  admin_id bigint references users(id) on delete set null,
  created_at bigint not null
);
create index announcements_time on announcements(created_at desc);
alter table announcements enable row level security;
create table feature_switches (
  feature text primary key,
  plans text not null default '[]',
  users text not null default '[]',
  admin_id bigint references users(id) on delete set null,
  updated_at bigint not null
);
alter table feature_switches enable row level security;
`,
  },
{
    // Email changes wait for a click from the new address; old handles forward (and stay reserved) for a while.
    id: "0028_email_change_handle_history",
    sql: `
alter table users add column pending_email text;
alter table users add column pending_email_token text unique;
alter table users add column pending_email_at bigint;
create table handle_history (
  old_handle text primary key,
  user_id bigint not null references users(id) on delete cascade,
  forward int not null default 1,
  created_at bigint not null,
  expires_at bigint not null
);
create index handle_history_user on handle_history(user_id);
alter table handle_history enable row level security;
`,
  },
{
    // Where people came from (UTM tags or the referring site), for the waitlist and sign-ups.
    id: "0029_sources",
    sql: `
alter table waitlist add column source text not null default '';
alter table users add column signup_source text not null default '';
`,
  },
{
    // A consent becomes final exactly once: cancel and finalise both claim the row, and only one can win.
    id: "0030_share_consent_final",
    sql: `
alter table share_requests add column finalized_at bigint;
update share_requests r set finalized_at = r.decided_at from tracks t where t.id = r.track_id and r.status = 'allowed' and t.share_ok = 1;
`,
  },
{
    // Files waiting to be deleted from storage. Recorded before the rows that point to them go, so none is lost.
    id: "0031_storage_deletions",
    sql: `
create table storage_deletions (
  file_key text primary key,
  reason text not null default '',
  attempts int not null default 0,
  last_error text,
  created_at bigint not null,
  last_attempt_at bigint
);
alter table storage_deletions enable row level security;
`,
  },
{
    // Incidents can be marked handled; indexes for the nightly jobs and admin queries as data grows.
    id: "0032_resolved_and_indexes",
    sql: `
alter table incidents add column resolved_at bigint;
create index incidents_kind_time on incidents(kind, created_at desc);
create index tracks_retention_unreviewed on tracks(created_at) where deleted_at is null and decision is null;
create index tracks_retention_passed on tracks(decided_at) where deleted_at is null and decision = 'passed';
create index tracks_played_out on tracks(played_out_at) where played_out_at is not null;
create index rate_events_time on rate_events(created_at);
create index account_log_time on account_log(created_at);
create index outbox_status_time on outbox(status, created_at desc);
`,
  },
{
    // Site-wide on/off switches flipped from admin (sharing, bot check, open sign-up, pause uploads).
    id: "0033_switches",
    sql: `
create table switches (
  key text primary key,
  on_ int not null,
  admin_id bigint references users(id) on delete set null,
  updated_at bigint not null
);
alter table switches enable row level security;
`,
  },
{
    // Sign in with a 6-digit code emailed to the account address (instead of a password).
    id: "0034_login_codes",
    sql: `
create table login_codes (
  user_id bigint primary key references users(id) on delete cascade,
  code_hash text not null,
  attempts int not null default 0,
  expires_at bigint not null,
  created_at bigint not null
);
alter table login_codes enable row level security;
`,
  },
{
    // Send folders (paid, off in the beta): tracks sent together share a batch id so the receiver sees them as one folder.
    id: "0035_track_batches",
    sql: `
alter table tracks add column batch_id text;
create index tracks_batch on tracks(batch_id) where batch_id is not null;
`,
  },
{
    // Onboarding emails, each sent once: welcome on confirming the email, and a nudge 7 days later if nothing has arrived.
    id: "0036_onboarding_emails",
    sql: `
alter table users add column welcomed_at bigint;
alter table users add column first_track_nudged_at bigint;
update users set welcomed_at = created_at, first_track_nudged_at = created_at;
`,
  },
{
    // Shared collections (Team): teammates can listen to a collection's tracks and vote keep or pass with a note. The owner decides.
    id: "0037_shared_collections",
    sql: `
create table collection_members (
  collection_id bigint not null references collections(id) on delete cascade,
  user_id bigint not null references users(id) on delete cascade,
  added_at bigint not null,
  primary key (collection_id, user_id)
);
create index collection_members_user on collection_members(user_id);
create table track_votes (
  track_id bigint not null references tracks(id) on delete cascade,
  user_id bigint not null references users(id) on delete cascade,
  vote text not null check (vote in ('keep','pass')),
  note text not null default '',
  created_at bigint not null,
  primary key (track_id, user_id)
);
alter table collection_members enable row level security;
alter table track_votes enable row level security;
`,
  },
{
    // Playing a track in DJ sets is the sender's choice (off by default). Tracks sent earlier were sent under terms that allowed it.
    id: "0038_sets_consent",
    sql: `
alter table tracks add column sets_ok int not null default 0;
update tracks set sets_ok = 1;
`,
  },
{
    // Link names can change once a year; an undo back to the old name within the hold doesn't count.
    id: "0039_handle_changed_at",
    sql: `
alter table users add column handle_changed_at bigint;
`,
  },
{
    // Tap speed: how long the screen takes to respond after a tap or key press. No account, IP or query string is stored.
    id: "0040_tap_speed",
    sql: `
create table tap_timings (
  id bigint generated always as identity primary key,
  created_at bigint not null,
  path text not null,
  target text not null default '',
  ms int not null,
  device text not null default '',
  browser text not null default ''
);
create index tap_timings_created on tap_timings(created_at);
alter table tap_timings enable row level security;
`,
  },
{
    // Speed: besides taps, page changes inside the app ("nav") and the first appearance of a freshly opened page ("load").
    id: "0041_speed_kinds",
    sql: `
alter table tap_timings add column kind text not null default 'tap';
create index tap_timings_kind on tap_timings(kind, created_at);
`,
  },
{
    // Removes one batch of four fake timings sent to production by mistake while testing on 2026-10-05.
    // Matched by its exact values and the single timestamp the batch was saved with, so no real timing can match.
    id: "0042_remove_test_timings",
    sql: `
delete from tap_timings where created_at in (
  select created_at from tap_timings
  where path = '/dashboard/collections/:id' and ms = 850 and device = 'phone' and browser = 'Safari' and target = 'link'
) and device = 'phone' and browser = 'Safari' and (
  (path = '/dashboard/collections/:id' and ms = 850 and target = 'link') or
  (path = '/:link' and ms = 1400 and target = 'page') or
  (path = '/dashboard' and ms = 40 and target = 'Keep') or
  (path = '/:link' and ms = 20 and target = '')
);
`,
  },
{
    // Beta partners and feedback: when each account was last active (updated at most hourly), the admin's call notes
    // per person (by email, so invites not yet used can have notes too), and feedback status and page.
    id: "0043_partners_feedback",
    sql: `
alter table users add column last_active_at bigint;
create table partner_notes (
  email text primary key,
  note text not null default '',
  admin_id bigint references users(id) on delete set null,
  updated_at bigint not null
);
alter table partner_notes enable row level security;
alter table contact_messages add column feedback_status text not null default 'new' check (feedback_status in ('new', 'planned', 'fixed', 'wontdo'));
alter table contact_messages add column page text not null default '';
update contact_messages set page = substring(message from '\nPage: ([^\n]*)$'), message = regexp_replace(message, '\n\nPage: [^\n]*$', '')
  where topic like 'Feedback%' and message ~ '\nPage: [^\n]*$';
`,
  },
{
    // Scheduled job history (the latest run per job stays in app_state for the Overview); kept 90 days.
    id: "0044_job_runs",
    sql: `
create table job_runs (
  id bigint generated always as identity primary key,
  job text not null,
  started_at bigint not null,
  ms int not null,
  ok int not null,
  result text not null default ''
);
create index job_runs_job on job_runs(job, started_at);
alter table job_runs enable row level security;
`,
  },
{
    // Delivery tracking from Resend's webhooks: what happened after an email left us, and addresses we stop emailing
    // because they bounced for good or marked us as spam.
    id: "0045_email_delivery",
    sql: `
alter table outbox add column provider_id text;
alter table outbox add column delivery text not null default '';
alter table outbox add column delivery_at bigint;
create index outbox_provider on outbox(provider_id) where provider_id is not null;
create table email_suppressions (
  email text primary key,
  reason text not null check (reason in ('bounced', 'complained')),
  detail text not null default '',
  created_at bigint not null
);
alter table email_suppressions enable row level security;
`,
  },
{
    // Feature use: per account, per day, how often each part of FloorTest was used (no content), for Admin → Feature use.
    id: "0046_feature_use",
    sql: `
create table feature_use (
  user_id bigint not null references users(id) on delete cascade,
  feature text not null,
  day text not null,
  uses int not null default 1,
  primary key (user_id, feature, day)
);
create index feature_use_day on feature_use(day);
alter table feature_use enable row level security;
`,
  },
{
    // Indexes for the queries that run most (backend review, 2026-10-05): the Review Queue's status filters,
    // the duplicate check on every upload, email lookups that ignore case, foreign keys that cascades scan,
    // and the nightly clean-up's age filters. Small tables today, so building them here is quick.
    id: "0047_query_indexes",
    sql: `
create index tracks_user_decision on tracks(user_id, decision, created_at) where deleted_at is null;
create index tracks_user_decided on tracks(user_id, decided_at desc) where deleted_at is null and decision is not null;
create index tracks_user_size on tracks(user_id, size) where deleted_at is null;
create index tracks_sender_title on tracks(sender_id, lower(title)) where deleted_at is null;
create index tracks_duplicate_of on tracks(duplicate_of) where duplicate_of is not null;
create index events_track on events(track_id) where track_id is not null;
create index events_time on events(created_at);
create index contact_messages_user on contact_messages(user_id) where user_id is not null;
create index share_access_user on share_access(user_id);
create index share_access_time on share_access(created_at);
create index senders_email_lower on senders(lower(email));
create index outbox_to_lower on outbox(lower(to_email));
create index outbox_time on outbox(created_at);
create index uploads_receiver on uploads(receiver_id);
create index uploads_time on uploads(created_at);
`,
  },
{
    // Rules the database enforces itself (backend review, 2026-10-05). NOT VALID: they apply to every new or changed
    // row without re-checking old ones, so the update can't fail on historic data. Link names are unique whatever their case.
    id: "0048_constraints",
    sql: `
alter table users add constraint users_plan_known check (plan in ('free', 'pro', 'team')) not valid;
alter table users add constraint users_signin_alerts_flag check (signin_alerts in (0, 1)) not valid;
alter table tracks add constraint tracks_size_positive check (size >= 0) not valid;
alter table tracks add constraint tracks_flags check (share_ok in (0, 1) and share_download in (0, 1) and sets_ok in (0, 1)) not valid;
alter table tracks add constraint tracks_decision_known check (decision is null or decision in ('kept', 'passed')) not valid;
alter table collections add constraint collections_bpm_range check (bpm_min is null or bpm_max is null or bpm_min <= bpm_max) not valid;
alter table collections add constraint collections_sharing_flag check (allow_sharing in (0, 1)) not valid;
create unique index users_handle_lower on users(lower(handle));
`,
  },
{
    // Plans move from code into the database so Admin → Plans can change prices, limits, names, feature lists and
    // which features each plan unlocks, and add or retire plans. Seeded with today's three plans exactly.
    id: "0049_plans_table",
    sql: `
create table plans (
  id text primary key check (id ~ '^[a-z][a-z0-9_]{1,23}$'),
  name text not null,
  price_cents int not null default 0 check (price_cents >= 0),
  track_limit int not null check (track_limit > 0),
  blurb text not null default '',
  features text not null default '[]',
  share_downloads int not null default 0 check (share_downloads in (0, 1)),
  featured int not null default 0 check (featured in (0, 1)),
  position int not null default 0,
  retired_at bigint,
  updated_at bigint not null
);
alter table plans enable row level security;
insert into plans (id, name, price_cents, track_limit, blurb, features, share_downloads, featured, position, updated_at) values
  ('free', 'Free', 0, 20, 'Delete a track and the slot returns',
   '["20 active tracks","Your receiving link and public page","Review Queue, collections and Rekordbox export","Receipts and updates for your senders"]', 0, 0, 1, 0),
  ('pro', 'Pro', 699, 500, 'For active DJs and curators',
   '["500 active tracks","Everything in Free","Colleagues can download tracks you share","Paid features as they launch (stems, folders)"]', 1, 1, 2, 0),
  ('team', 'Team', 1299, 2000, 'For labels and crews who listen together',
   '["2,000 active tracks","Everything in Pro","Shared collections: up to 10 teammates listen and vote"]', 1, 0, 3, 0);
alter table users drop constraint if exists users_plan_known;
alter table users add constraint users_plan_fk foreign key (plan) references plans(id) not valid;
`,
  },
  {
    // Site wording and images edited in Admin → Site content: a draft and a published copy per page, plus every
    // published version so an older one can be restored.
    id: "0050_site_content",
    sql: `
create table site_content (
  page text primary key,
  draft text not null default '{}',
  published text not null default '{}',
  admin_id bigint references users(id) on delete set null,
  updated_at bigint not null,
  published_at bigint
);
create table site_content_versions (
  id bigint generated always as identity primary key,
  page text not null,
  body text not null,
  admin_id bigint references users(id) on delete set null,
  created_at bigint not null
);
create index site_content_versions_page on site_content_versions (page, created_at desc);
alter table site_content enable row level security;
alter table site_content_versions enable row level security;
`,
  },
  {
    // Who the account is for: a DJ/curator, a producer, or a label/A&R team. Asked at sign-up so beta feedback can be told apart;
    // existing accounts stay unset until they pick in Settings.
    id: "0051_user_kind",
    sql: `
alter table users add column kind text check (kind in ('dj', 'producer', 'label'));
`,
  },
  {
    // Proof of agreement at sign-up: when the person ticked "18 or over and agree to the Terms", and which Terms
    // (the date on the legal pages). Older accounts agreed through the sign-up notice and stay unset.
    id: "0052_terms_acceptance",
    sql: `
alter table users add column terms_accepted_at bigint;
alter table users add column terms_version text;
`,
  },
  {
    // Senders must say whether AI was used to make a track; receivers see it on the track. Older tracks stay unset.
    id: "0053_track_ai_use",
    sql: `
alter table tracks add column ai_use text check (ai_use in ('none', 'partial', 'full'));
`,
  },
  {
    // Admin CRM: announcements go to an exact list of people chosen by filters (plan, account type, tag, joined,
    // activity), so the bell and email always reach the same audience. Older announcements are backfilled to who
    // they reached then. Plus private admin tags and notes on accounts.
    id: "0054_admin_crm",
    sql: `
create table announcement_recipients (
  announcement_id bigint not null references announcements(id) on delete cascade,
  user_id bigint not null references users(id) on delete cascade,
  primary key (announcement_id, user_id)
);
create index announcement_recipients_user on announcement_recipients (user_id);
insert into announcement_recipients (announcement_id, user_id)
  select a.id, u.id from announcements a join users u on (a.audience = 'all' or u.plan = a.audience) and u.created_at <= a.created_at;
alter table announcements drop constraint if exists announcements_audience_check;
update announcements set audience = case audience when 'all' then 'Everyone' when 'free' then 'Free' when 'pro' then 'Pro' when 'team' then 'Team' else audience end;
alter table announcement_recipients enable row level security;
alter table users add column admin_tags text not null default '';
create table account_notes (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  admin_id bigint references users(id) on delete set null,
  body text not null,
  created_at bigint not null
);
create index account_notes_user on account_notes (user_id, created_at desc);
alter table account_notes enable row level security;
`,
  },
  {
    // Marketing consent, kept apart from product news, with when each was given (proof of consent).
    // Newsletter sign-ups from people without an account, confirmed by email (double opt-in).
    id: "0055_marketing_consent",
    sql: `
alter table users add column notify_marketing int not null default 0 check (notify_marketing in (0, 1));
alter table users add column product_consent_at bigint;
alter table users add column marketing_consent_at bigint;
update users set product_consent_at = created_at where notify_product = 1;
create table newsletter_subscribers (
  id bigint generated always as identity primary key,
  email text not null unique,
  token text not null unique,
  marketing int not null default 0 check (marketing in (0, 1)),
  source text not null default '',
  created_at bigint not null,
  confirmed_at bigint,
  unsubscribed_at bigint
);
alter table newsletter_subscribers enable row level security;
`,
  },
  {
    // Legal name for records, accounting and billing, kept private. The public name stays in users.name
    // (professional name, or the username when none is given). Older accounts fill these in from Settings.
    id: "0056_legal_name",
    sql: `
alter table users add column first_name text not null default '';
alter table users add column last_name text not null default '';
`,
  },
  {
    // Profile links on a receiver's page (Instagram, TikTok, Spotify, Apple Music, SoundCloud…), as JSON [{platform, url}].
    id: "0057_profile_links",
    sql: `
alter table users add column links text not null default '[]';
`,
  },
  {
    // Senders' own profile links (Instagram, Spotify…), remembered per receiver. Shown as "not verified".
    id: "0058_sender_links",
    sql: `
alter table senders add column links text not null default '[]';
`,
  },
  {
    // Releases: an EP or album sent as a folder, shown to the receiver as one release. Replaces folder batches (existing
    // batches become releases). Plus details read from the files themselves (track number, key, ISRC).
    id: "0059_releases",
    sql: `
create table releases (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{16,40}$'),
  user_id bigint not null references users(id) on delete cascade,
  sender_id bigint references senders(id) on delete set null,
  title text not null default '',
  artist text not null default '',
  kind text not null default 'ep' check (kind in ('ep', 'album')),
  created_at bigint not null
);
create index releases_user on releases (user_id, created_at desc);
alter table releases enable row level security;
insert into releases (id, user_id, sender_id, title, kind, created_at)
  select batch_id, min(user_id), min(sender_id), 'Folder', 'ep', min(created_at) from tracks
  where batch_id is not null and batch_id ~ '^[A-Za-z0-9_-]{16,40}$' group by batch_id;
alter table tracks rename column batch_id to release_id;
update tracks set release_id = null where release_id is not null and release_id not in (select id from releases);
alter table tracks add constraint tracks_release_fk foreign key (release_id) references releases(id) on delete set null;
create index tracks_release on tracks (release_id) where release_id is not null;
alter table tracks add column track_no int check (track_no between 1 and 99);
alter table tracks add column musical_key text not null default '';
alter table tracks add column isrc text not null default '';
`,
  },
  {
    // Which receivers accept EP/album folders, and how big: set per plan in Admin → Plans (0 = no folders).
    // Pro 1 GB, Team 3 GB. Replaces the "folders" feature switch, which went by the sender's plan.
    id: "0060_plan_folder_limit",
    sql: `
alter table plans add column folder_bytes bigint not null default 0 check (folder_bytes >= 0);
update plans set folder_bytes = 1073741824 where id = 'pro';
update plans set folder_bytes = 3221225472 where id = 'team';
delete from feature_switches where feature = 'folders';
`,
  },
  {
    // Up to 3 tracks sent together share one batch: one send against the daily limit, 250 MB between them.
    id: "0061_track_batches",
    sql: `
alter table tracks add column batch_id text;
create index tracks_send_batch on tracks (user_id, batch_id) where batch_id is not null;
`,
  },
  {
    // Senders without an account confirm their email with a 6-digit code before sending. Replaces the
    // "confirm your email" link in receipts (and its token); saved receipt wording drops that block.
    id: "0062_sender_codes",
    sql: `
create table sender_codes (
  email text primary key,
  code_hash text not null,
  expires_at bigint not null,
  attempts int not null default 0,
  created_at bigint not null
);
alter table sender_codes enable row level security;
alter table senders drop column verify_token;
update site_content set draft = replace(draft, '{confirm_block}', ''), published = replace(published, '{confirm_block}', '') where page = 'email_delivered';
`,
  },
  {
    // The admin area gets its own sign-in on its own host (ops.floortest.app): password and two-step code every time,
    // 1 hour idle / 8 hours at most. "View as" crosses to the main site with a single-use, 60-second ticket.
    id: "0063_ops_sessions",
    sql: `
create table admin_sessions (
  token_hash text primary key,
  user_id bigint not null references users(id) on delete cascade,
  created_at bigint not null,
  last_seen_at bigint not null,
  expires_at bigint not null
);
create index admin_sessions_user on admin_sessions(user_id);
alter table admin_sessions enable row level security;
create table view_tickets (
  token_hash text primary key,
  admin_id bigint not null references users(id) on delete cascade,
  user_id bigint not null references users(id) on delete cascade,
  expires_at bigint not null
);
alter table view_tickets enable row level security;
`,
  },
  {
    // Pro and Team receivers can cap a callout ("Stop at 50 tracks"). When the cap is reached the callout is marked
    // full and behaves like a closed one until the cap is raised or removed.
    id: "0064_callout_caps",
    sql: `
alter table collections add column max_tracks int check (max_tracks between 1 and 100000);
alter table collections add column full_at bigint;
`,
  },
  {
    // Collections (callouts) can have their own artwork, shown on the dashboard and on the link while receiving.
    id: "0065_collection_art",
    sql: `alter table collections add column art_key text;`,
  },
  {
    // The admin Overview counts recent sign-ups and tracks, and open messages and incidents, on every view.
    id: "0066_overview_indexes",
    sql: `
create index if not exists users_created on users(created_at);
create index if not exists tracks_created on tracks(created_at);
create index if not exists contact_open on contact_messages(topic) where handled_at is null;
create index if not exists incidents_open on incidents(kind) where resolved_at is null;
`,
  },
  {
    // The ops team: people the super admin (ADMIN_EMAILS) lets into ops with a role. Extra and removed permissions
    // are per person, on top of the role's defaults (see src/lib/ops-perms.ts).
    id: "0067_ops_members",
    sql: `
create table ops_members (
  user_id bigint primary key references users(id) on delete cascade,
  role text not null check (role in ('care', 'developer', 'product', 'sales')),
  grant_perms text not null default '',
  deny_perms text not null default '',
  invited_by bigint references users(id) on delete set null,
  created_at bigint not null,
  disabled_at bigint
);
alter table ops_members enable row level security;
`,
  },
  {
    // Yearly prices, set per plan in Admin → Plans (0 = not set yet). Pro and Team start at the agreed prices.
    id: "0068_yearly_prices",
    sql: `
alter table plans add column yearly_price_cents int not null default 0 check (yearly_price_cents between 0 and 1000000);
update plans set yearly_price_cents = 7799 where id = 'pro';
update plans set yearly_price_cents = 14499 where id = 'team';
`,
  },
  {
    // Discounts on top of list prices (Admin → Plans): a percentage off, an optional label and end date.
    // List prices never change; the plans page shows them struck through while a discount runs.
    id: "0069_plan_discounts",
    sql: `
alter table plans add column discount_pct int not null default 0 check (discount_pct between 0 and 90);
alter table plans add column discount_label text not null default '';
alter table plans add column discount_ends_at bigint;
`,
  },
  {
    // During the beta, Pro and Team are by request: people say who they are, ops approves the plan that fits.
    id: "0070_plan_requests",
    sql: `
create table plan_requests (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  plan text not null,
  kind text not null,
  org text not null default '',
  link text not null default '',
  volume text not null default '',
  note text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'withdrawn')),
  granted_plan text,
  decided_by bigint references users(id) on delete set null,
  decided_at bigint,
  decision_note text not null default '',
  created_at bigint not null
);
create unique index plan_requests_one_pending on plan_requests(user_id) where status = 'pending';
create index plan_requests_status on plan_requests(status, created_at);
alter table plan_requests enable row level security;
`,
  },
  {
    // Links between tables that had no index: deleting a track or account otherwise scans these tables in full.
    id: "0071_fk_indexes",
    sql: `
create index if not exists account_log_track on account_log(track_id) where track_id is not null;
create index if not exists takedowns_track on takedowns(track_id);
create index if not exists password_resets_user on password_resets(user_id);
create index if not exists releases_sender on releases(sender_id);
create index if not exists track_votes_user on track_votes(user_id);
create index if not exists users_referred_by on users(referred_by) where referred_by is not null;
`,
  },
  {
    // Track artwork: an optional image senders attach, for receivers whose plan includes it (Team).
    id: "0072_track_art",
    sql: `
alter table plans add column if not exists track_art integer not null default 0;
update plans set track_art = 1 where id = 'team';
alter table tracks add column if not exists art_key text;
`,
  },
  {
    // Google sign-in: the Google account (its permanent id) pinned to a FloorTest account, one each way.
    id: "0073_google_link",
    sql: `
alter table users add column if not exists google_sub text;
alter table users add column if not exists google_linked_at bigint;
create unique index if not exists users_google_sub on users(google_sub) where google_sub is not null;
`,
  },
  {
    // "View as" tickets remember the exact ops session that asked, so viewing ends with that session.
    id: "0074_view_ticket_session",
    sql: `alter table view_tickets add column if not exists session_hash text not null default '';`,
  },
  {
    // The mobile app signs in through the same sessions table (kind 'app'), so every "sign out everywhere",
    // password change and ops sign-out also signs out the phone.
    id: "0075_app_sessions",
    sql: `
alter table sessions add column if not exists kind text not null default 'web';
alter table sessions add column if not exists label text not null default '';
`,
  },
  {
    // "Email me when it reopens": senders who hit a closed, full or paused link leave an address; one email goes out
    // when that receiver's link takes uploads again. One pending row per address and receiver.
    id: "0076_reopen_alerts",
    sql: `
create table if not exists reopen_alerts (
  id serial primary key,
  user_id integer not null references users(id) on delete cascade,
  email text not null,
  created_at bigint not null,
  sent_at bigint
);
create unique index if not exists reopen_alerts_pending on reopen_alerts(user_id, email) where sent_at is null;
create index if not exists reopen_alerts_user on reopen_alerts(user_id);
alter table reopen_alerts enable row level security;
`,
  },
  {
    // Plan cards now derive their extras (folders, artwork, colleague downloads) from what each plan really enables,
    // so the seeded free-text lines that promised held or already-live features go. Only untouched seed text is replaced.
    id: "0077_plan_features_truth",
    sql: `
update plans set features = '["500 active tracks","Everything in Free"]'
  where id = 'pro' and features = '["500 active tracks","Everything in Free","Colleagues can download tracks you share","Paid features as they launch (stems, folders)"]';
update plans set features = '["2,000 active tracks","Everything in Pro"]'
  where id = 'team' and features = '["2,000 active tracks","Everything in Pro","Shared collections: up to 10 teammates listen and vote"]';
`,
  },
  {
    // Moving a link off a closed collection becomes the receiver's choice (Settings → Receiving), off by default:
    // a closing date set on purpose must never quietly reopen the link to another collection.
    id: "0078_reroute_opt_in",
    sql: `
alter table users add column if not exists reroute_closed integer not null default 0;
`,
  },
  {
    // Review Together: the owner and their teammates comment on tracks and keep one shared shortlist; the owner can let
    // teammates make the Keep / Not for me call. All internal to the team: senders never see any of it.
    id: "0079_review_together",
    sql: `
create table if not exists track_comments (
  id bigint generated always as identity primary key,
  track_id bigint not null references tracks(id) on delete cascade,
  user_id bigint not null references users(id) on delete cascade,
  body text not null,
  created_at bigint not null
);
create index if not exists track_comments_track on track_comments(track_id, created_at);
alter table track_comments enable row level security;
create table if not exists track_shortlist (
  track_id bigint primary key references tracks(id) on delete cascade,
  user_id bigint not null references users(id) on delete cascade,
  created_at bigint not null
);
alter table track_shortlist enable row level security;
alter table collections add column if not exists team_can_decide integer not null default 0;
`,
  },
  {
    // Share links keep only a fingerprint (SHA-256) of their secret, never the secret itself: a leaked database can't be
    // turned into working links. Existing links keep working (their fingerprint is taken now) and the plain codes go.
    id: "0080_share_token_hash",
    sql: `
alter table track_shares add column if not exists token_hash text;
update track_shares set token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') where token is not null and token_hash is null;
alter table track_shares alter column token drop not null;
update track_shares set token = null;
create unique index if not exists track_shares_token_hash on track_shares(token_hash);
`,
  },
  {
    // Collection share links (sharing phase 2): their own random ID (only a fingerprint stored), named verified
    // recipients, email codes, short access sessions, requests to join, and an activity trail. Separate from the
    // submission link. Behind the "sharing" switch.
    id: "0081_collection_links",
    sql: `
create table if not exists collection_links (
  id bigint generated always as identity primary key,
  collection_id bigint not null references collections(id) on delete cascade,
  created_by bigint not null references users(id) on delete cascade,
  label text not null default '',
  token_hash text not null unique,
  generation int not null default 1,
  permission text not null check (permission in ('listen', 'download')),
  requests_on int not null default 1,
  requests_paused_at bigint,
  expires_at bigint,
  revoked_at bigint,
  created_at bigint not null
);
create index if not exists collection_links_collection on collection_links(collection_id);
create table if not exists link_recipients (
  id bigint generated always as identity primary key,
  link_id bigint not null references collection_links(id) on delete cascade,
  kind text not null check (kind in ('email', 'domain', 'user')),
  value text not null,
  permission text not null check (permission in ('listen', 'download')),
  expires_at bigint,
  added_by bigint references users(id) on delete set null,
  added_at bigint not null,
  removed_at bigint,
  request_id bigint
);
create unique index if not exists link_recipients_live on link_recipients(link_id, kind, value) where removed_at is null;
create table if not exists link_sessions (
  id bigint generated always as identity primary key,
  link_id bigint not null references collection_links(id) on delete cascade,
  recipient_id bigint references link_recipients(id) on delete cascade,
  email text not null,
  user_id bigint references users(id) on delete cascade,
  token_hash text not null unique,
  generation int not null,
  notice_version text not null,
  accepted_at bigint not null,
  created_at bigint not null,
  expires_at bigint not null,
  revoked_at bigint,
  last_seen_at bigint
);
create index if not exists link_sessions_link on link_sessions(link_id);
create table if not exists link_codes (
  link_id bigint not null references collection_links(id) on delete cascade,
  email text not null,
  code_hash text not null,
  expires_at bigint not null,
  attempts int not null default 0,
  created_at bigint not null,
  primary key (link_id, email)
);
create table if not exists link_requests (
  id bigint generated always as identity primary key,
  link_id bigint not null references collection_links(id) on delete cascade,
  collection_id bigint not null references collections(id) on delete cascade,
  email text not null,
  user_id bigint references users(id) on delete set null,
  name text not null default '',
  note text not null default '',
  status text not null check (status in ('pending', 'approved', 'declined', 'blocked')),
  created_at bigint not null,
  decided_at bigint,
  decided_by bigint references users(id) on delete set null
);
create index if not exists link_requests_link on link_requests(link_id, status);
create index if not exists link_requests_collection_email on link_requests(collection_id, email);
create table if not exists link_events (
  id bigint generated always as identity primary key,
  link_id bigint not null references collection_links(id) on delete cascade,
  email text,
  user_id bigint references users(id) on delete set null,
  kind text not null,
  track_id bigint references tracks(id) on delete set null,
  detail text not null default '',
  created_at bigint not null
);
create index if not exists link_events_link on link_events(link_id, created_at);
alter table collection_links enable row level security;
alter table link_recipients enable row level security;
alter table link_sessions enable row level security;
alter table link_codes enable row level security;
alter table link_requests enable row level security;
alter table link_events enable row level security;
`,
  },
  {
    // Which sharing wording a track was sent under (null: none, or the 1 Oct colleague model). Collection share
    // links play only tracks with a value here, so tracks sent before the new wording are never opened up.
    id: "0082_track_share_terms",
    sql: `
alter table tracks add column if not exists share_terms text;
`,
  },
  {
    // Account teams: a label, radio station or crew has one account (its owner's) and invites people to work its desk,
    // each with their own login. Seats come from the plan (Free 1, Pro 2, Team 5) plus add-on seats. Events and the
    // account log record which person did each thing. Behind the "teams" switch.
    id: "0083_account_teams",
    sql: `
create table if not exists account_members (
  id bigserial primary key,
  account_id bigint not null references users(id) on delete cascade,
  user_id bigint not null references users(id) on delete cascade,
  role text not null check (role in ('admin', 'member')),
  invited_by bigint references users(id) on delete set null,
  created_at bigint not null,
  unique (account_id, user_id),
  check (account_id <> user_id)
);
create index if not exists account_members_user on account_members(user_id);
create table if not exists account_invites (
  id bigserial primary key,
  account_id bigint not null references users(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin', 'member')),
  token_hash text not null unique,
  invited_by bigint references users(id) on delete set null,
  created_at bigint not null,
  expires_at bigint not null,
  accepted_at bigint,
  revoked_at bigint
);
create index if not exists account_invites_account on account_invites(account_id);
alter table users add column if not exists extra_seats int not null default 0 check (extra_seats between 0 and 500);
alter table plans add column if not exists seats int not null default 1 check (seats between 1 and 500);
update plans set seats = 2 where id = 'pro';
update plans set seats = 5 where id = 'team';
alter table events add column if not exists actor_id bigint references users(id) on delete set null;
alter table account_log add column if not exists actor_id bigint references users(id) on delete set null;
-- Who made each Keep / Not for me (and as what), so owners and admins can override members and not the other way round.
alter table tracks add column if not exists decided_by bigint references users(id) on delete set null;
alter table tracks add column if not exists decided_role text check (decided_role in ('owner', 'admin', 'member'));
-- Replies from members can need approval first: off, or on with one approver (the owner or a teammate).
alter table users add column if not exists reply_approval int not null default 0 check (reply_approval in (0, 1));
alter table users add column if not exists reply_approver_id bigint references users(id) on delete set null;
create table if not exists held_replies (
  id bigserial primary key,
  account_id bigint not null references users(id) on delete cascade,
  author_id bigint references users(id) on delete set null,
  sender_id bigint not null references senders(id) on delete cascade,
  track_id bigint references tracks(id) on delete set null,
  body text not null,
  status text not null default 'waiting' check (status in ('waiting', 'sent', 'rejected')),
  decided_by bigint references users(id) on delete set null,
  decided_at bigint,
  created_at bigint not null
);
create index if not exists held_replies_account on held_replies(account_id, status);
alter table account_members enable row level security;
alter table account_invites enable row level security;
alter table held_replies enable row level security;
`,
  },
  {
    // Review Together folds into account teams: the per-collection guest list (collection_members) and guest votes
    // (track_votes) are no longer read; their rows stay for now. Plan wording about them goes (seats show on cards).
    id: "0084_review_together_into_teams",
    sql: `
update plans set features = replace(features, ',"Shared collections: up to 10 teammates listen and vote"', '') where id = 'team';
update plans set features = replace(features, '"Colleagues can download tracks you share",', '') where id = 'pro';
`,
  },
  {
    // Drop the retired sharing and guest-review tables and columns (recorded in docs/retired.md): the 1 Oct per-track
    // colleague sharing and the per-collection Review Together guests. Nothing reads or writes them since 11 Oct.
    id: "0085_drop_retired",
    sql: `
drop table if exists share_access;
drop table if exists track_shares;
drop table if exists share_requests;
drop table if exists track_votes;
drop table if exists collection_members;
alter table tracks drop constraint if exists tracks_flags;
alter table tracks drop column if exists share_download;
alter table tracks add constraint tracks_flags check (share_ok in (0, 1) and sets_ok in (0, 1)) not valid;
alter table plans drop column if exists share_downloads;
alter table collections drop column if exists team_can_decide;
delete from feature_switches where feature = 'shared';
`,
  },
  {
    // The bell on a team desk is per person: each member keeps their own seen and cleared times for that desk,
    // so one person clearing it doesn't empty everyone else's.
    id: "0086_member_bell",
    sql: `
alter table account_members add column if not exists notifications_seen_at bigint;
alter table account_members add column if not exists notifications_cleared_at bigint;
`,
  },
  {
    // The recovery copy (the "vault": a second private bucket with its own key). One row per stored file already
    // copied there, so the nightly copy only sends what's new, and a privacy deletion knows to delete the copy too.
    id: "0087_vault_copies",
    sql: `
create table if not exists vault_copies (
  file_key text primary key,
  size bigint,
  copied_at bigint not null
);
alter table vault_copies enable row level security;
`,
  },
  {
    // The Monday "Did any of these get played?" prompt on DJ desks: the Monday (local date) it was last answered, so
    // marking tracks or "None this weekend" closes it until the next week.
    id: "0088_played_out_prompt",
    sql: `
alter table users add column if not exists played_out_prompt_week text;
`,
  },
  {
    // The Tuesday reminder for the same question, sent once per week (the Monday date it was sent for).
    id: "0089_played_out_reminder",
    sql: `
alter table users add column if not exists played_out_reminded_week text;
`,
  },
  {
    // The names of the stems a sender uploaded, kept apart from the stem files: the files leave with the track, the
    // sender's receipt keeps its list, so it never shows that the track left the desk.
    id: "0090_stems_sent",
    sql: `
alter table tracks add column if not exists stems_sent text;
update tracks t set stems_sent = (select json_agg(s.name order by s.created_at)::text from stems s where s.track_id = t.id)
  where exists (select 1 from stems s where s.track_id = t.id);
`,
  },
  {
    // Emails already in the outbox keep their sign-in codes and private links (receipts, resets, invites, email
    // confirmations, sender history). New ones are stored with them hidden (sendMail secrets); this hides the old ones
    // the same way, so the Email log and Settings → Notifications never show a way into an account or a receipt.
    id: "0091_outbox_hide_secrets",
    sql: `
update outbox set
  body = regexp_replace(
    regexp_replace(body, '/(receipt|reset|verify-email|confirm-email|join|sent|newsletter/confirm)/[A-Za-z0-9._~-]+', '/\\1/•••••• (hidden)', 'g'),
    '(sign-in code is:|code to open a private FloorTest collection:|code to confirm your email and send your music:)(\\s+)[0-9]{6}', '\\1\\2•••••• (hidden)', 'g'),
  subject = regexp_replace(subject, '^(\\[Staging → [^]]*\\] )?[0-9]{6}( is your FloorTest)', '\\1•••••• (hidden)\\2')
where body ~ '/(receipt|reset|verify-email|confirm-email|join|sent|newsletter/confirm)/[A-Za-z0-9._~-]+'
   or subject ~ '[0-9]{6} is your FloorTest';
update incidents set detail = regexp_replace(detail, '^(\\[Staging → [^]]*\\] )?[0-9]{6}( is your FloorTest)', '\\1•••••• (hidden)\\2')
where kind = 'email_failed' and detail ~ '[0-9]{6} is your FloorTest';
`,
  },
  {
    // A deleted account's link names stay reserved (with no account behind them), so nobody can take over a link
    // that's still in bios and on flyers and receive music meant for someone else.
    id: "0092_released_handles",
    sql: `
create table released_handles (
  handle text primary key,
  released_at bigint not null,
  expires_at bigint not null
);
alter table released_handles enable row level security;
`,
  },
  {
    // An upload is finished once: completing claims it first, so two completes sent at the same moment can't each
    // make a track (or a stem). A claim older than a few minutes (a crash mid-way) can be taken again.
    // checked_at: the start passed the send limits, so it counts as a release's or batch's first track.
    id: "0093_upload_claims",
    // storage_deletions.not_before: a file whose upload link may still be live is deleted again once it has expired.
    sql: `alter table uploads add column claimed_at bigint;
alter table uploads add column checked_at bigint;
alter table storage_deletions add column not_before bigint;`,
  },
  {
    // Email-change and email-confirmation links are stored as their SHA-256 (like reset and session tokens), so a copy
    // of the database holds nothing that works as the link. Links already sent keep working: their stored values are
    // hashed here the same way (a raw link is 32 characters, never 64 hex, so this runs once).
    id: "0094_hash_email_tokens",
    sql: `update users set email_verify_token = encode(sha256(convert_to(email_verify_token, 'UTF8')), 'hex')
where email_verify_token is not null and email_verify_token !~ '^[a-f0-9]{64}$';
update users set pending_email_token = encode(sha256(convert_to(pending_email_token, 'UTF8')), 'hex')
where pending_email_token is not null and pending_email_token !~ '^[a-f0-9]{64}$';`,
  },
  {
    // Seven account types instead of three (owner, 14 Oct): DJ, Producer / DJ, A&R, Label / Radio, Artist, Curator, Music
    // professional. Existing accounts move to the nearest one (producer → Producer / DJ, label → Label / Radio). kind_note
    // is an optional "what do you do"; tools holds the owner's on/off choices that differ from the type's defaults.
    id: "0095_account_types",
    sql: `
alter table users drop constraint if exists users_kind_check;
update users set kind = 'producer_dj' where kind = 'producer';
update users set kind = 'label_radio' where kind = 'label';
alter table users add constraint users_kind_check check (kind in ('dj', 'producer_dj', 'ar', 'label_radio', 'artist', 'curator', 'music_pro'));
alter table users add column kind_note text not null default '';
alter table users add column tools text;
`,
  },
  {
    // Sessions remember which device signed in (for the Security page's devices list) and when they were last used:
    // a browser session idle for 14 days ends, and the list shows "last used".
    id: "0095_session_devices",
    sql: `alter table sessions add column last_seen_at bigint;
alter table sessions add column device text not null default '';`,
  },
  {
    // "Listened" counted by the server (Codex review, 19 Oct): one row per person and track while it plays. The player
    // checks in about every 10 s; each check-in is credited with no more than the real time since the last one (capped),
    // so the browser can't claim a listen it didn't sit through. Tied to the sign-in it started from. Gone once the
    // track counts as listened, or with the track.
    id: "0096_listen_sessions",
    sql: `create table listens (
  track_id bigint not null references tracks(id) on delete cascade,
  actor_id bigint not null references users(id) on delete cascade,
  session_hash text not null,
  started_at bigint not null,
  last_beat_at bigint,
  credited_ms bigint not null default 0 check (credited_ms >= 0),
  primary key (track_id, actor_id)
);
alter table listens enable row level security;`,
  },
  {
    // Each provider webhook event is acted on once (Codex review, 19 Oct): its ID is recorded before anything changes,
    // so a retried or replayed delivery report (and later Paddle events) does nothing twice. Kept 30 days.
    id: "0097_webhook_receipts",
    sql: `create table webhook_receipts (
  provider text not null,
  event_id text not null,
  received_at bigint not null,
  primary key (provider, event_id)
);
create index webhook_receipts_age on webhook_receipts(received_at);
alter table webhook_receipts enable row level security;`,
  },
  {
    // Per-person rules (owner, 21 Oct): a second lock under the app's own checks. The app's login owns the tables, so
    // row-level security doesn't apply to it; code that works for a signed-in person switches to `ft_person` for that
    // transaction (`asPerson` in src/lib/db) with `ft.person` set to their id. As `ft_person` a row is visible only on a
    // desk the person may work (their own, or a team account they're a member of). Tables not granted here refuse
    // `ft_person` outright, so a path that needs them fails loudly instead of quietly seeing nothing.
    id: "0097_person_rules",
    sql: `do $$ begin if not exists (select 1 from pg_roles where rolname = 'ft_person') then create role ft_person nologin; end if; end $$;
grant ft_person to current_user with set true;
create or replace function ft_person_id() returns bigint language sql stable as $$ select nullif(current_setting('ft.person', true), '')::bigint $$;
create or replace function ft_desk(desk bigint) returns boolean language sql stable security definer set search_path = public as $$ select desk = ft_person_id() or exists (select 1 from account_members m where m.account_id = desk and m.user_id = ft_person_id()) $$;
create or replace function ft_sees_user(uid bigint) returns boolean language sql stable security definer set search_path = public as $$ select ft_desk(uid) or exists (select 1 from account_members m where m.user_id = uid and ft_desk(m.account_id)) $$;
revoke all on function ft_desk(bigint) from public;
revoke all on function ft_sees_user(bigint) from public;
grant execute on function ft_person_id(), ft_desk(bigint), ft_sees_user(bigint) to ft_person;
grant select, update on users to ft_person;
grant select on account_members to ft_person;
grant select, insert, update, delete on collections, tracks, senders, releases, events, stems, listens, track_comments, track_shortlist, held_replies to ft_person;
create policy person_users_read on users for select to ft_person using (ft_sees_user(id));
create policy person_users_own on users for update to ft_person using (id = ft_person_id()) with check (id = ft_person_id());
create policy person_members on account_members for select to ft_person using (user_id = ft_person_id() or ft_desk(account_id));
create policy person_collections on collections for all to ft_person using (ft_desk(user_id)) with check (ft_desk(user_id));
create policy person_tracks on tracks for all to ft_person using (ft_desk(user_id)) with check (ft_desk(user_id));
create policy person_senders on senders for all to ft_person using (ft_desk(user_id)) with check (ft_desk(user_id));
create policy person_releases on releases for all to ft_person using (ft_desk(user_id)) with check (ft_desk(user_id));
create policy person_events on events for all to ft_person using (ft_desk(user_id)) with check (ft_desk(user_id));
create policy person_held_replies on held_replies for all to ft_person using (ft_desk(account_id)) with check (ft_desk(account_id));
create policy person_stems on stems for all to ft_person using (exists (select 1 from tracks t where t.id = stems.track_id)) with check (exists (select 1 from tracks t where t.id = stems.track_id));
create policy person_listens on listens for all to ft_person using (exists (select 1 from tracks t where t.id = listens.track_id)) with check (actor_id = ft_person_id() and exists (select 1 from tracks t where t.id = listens.track_id));
create policy person_comments on track_comments for all to ft_person using (exists (select 1 from tracks t where t.id = track_comments.track_id)) with check (user_id = ft_person_id() and exists (select 1 from tracks t where t.id = track_comments.track_id));
create policy person_shortlist on track_shortlist for all to ft_person using (exists (select 1 from tracks t where t.id = track_shortlist.track_id)) with check (exists (select 1 from tracks t where t.id = track_shortlist.track_id));`,
  },
  {
    // Integrity (Codex review, phase B items 2 and 3; 24 Oct). Additive only: new rules are NOT VALID, so they bind every
    // new or changed row without rechecking history, and nothing here drops or rewrites data except closing duplicate
    // live invites (the newest stays).
    // - tracks.upload_ref: the fingerprint of the upload a track came from, unique, so a retried "complete" returns the
    //   same track instead of making a second one (src/lib/intake.ts completeUpload).
    // - request_claims: one row per action that must happen once (a reply), claimed before it runs (src/lib/once.ts).
    // - Ownership the database can check: a track's sender and collection, an event's sender and a held reply's sender
    //   are on the same desk as the row itself.
    // - Sizes and lengths can't go below zero; one live invite per email per team.
    id: "0098_integrity",
    sql: `alter table tracks add column if not exists upload_ref text;
create unique index if not exists tracks_upload_ref on tracks(upload_ref) where upload_ref is not null;
create table if not exists request_claims (
  scope text not null,
  key text not null,
  created_at bigint not null,
  primary key (scope, key)
);
create index if not exists request_claims_age on request_claims(created_at);
alter table request_claims enable row level security;
alter table senders add constraint senders_id_desk unique (id, user_id);
alter table collections add constraint collections_id_desk unique (id, user_id);
alter table tracks add constraint tracks_sender_same_desk foreign key (sender_id, user_id) references senders(id, user_id) on delete cascade not valid;
alter table tracks add constraint tracks_collection_same_desk foreign key (collection_id, user_id) references collections(id, user_id) on delete set null (collection_id) not valid;
alter table events add constraint events_sender_same_desk foreign key (sender_id, user_id) references senders(id, user_id) on delete cascade not valid;
alter table held_replies add constraint held_replies_sender_same_desk foreign key (sender_id, account_id) references senders(id, user_id) on delete cascade not valid;
alter table uploads add constraint uploads_size_ok check (size >= 0) not valid;
alter table stems add constraint stems_size_ok check (size >= 0) not valid;
alter table tracks add constraint tracks_duration_ok check (duration is null or duration >= 0) not valid;
update account_invites set revoked_at = created_at where accepted_at is null and revoked_at is null
  and id not in (select max(id) from account_invites where accepted_at is null and revoked_at is null group by account_id, lower(email));
create unique index if not exists account_invites_one_live on account_invites(account_id, lower(email)) where accepted_at is null and revoked_at is null;`,
  },
  {
    // Leftover uploads (Codex review, 24 Oct): a cover photo, collection artwork or site image is written down here
    // before it is stored and crossed off once the database points to it; the nightly job queues the ones nothing
    // points to after a week (src/lib/file-reservations.ts). No personal data: storage keys only.
    id: "0099_file_reservations",
    sql: `create table if not exists file_reservations (
  file_key text primary key,
  kind text not null check (kind in ('cover', 'collection_art', 'site_image')),
  created_at bigint not null
);
create index if not exists file_reservations_age on file_reservations(created_at);
alter table file_reservations enable row level security;`,
  },
  {
    // File fingerprints (Codex review, phase B item 1, 24 Oct): a SHA-256 and byte size per stored file, computed by the
    // server from its own copy; status 'mismatch' or 'missing' holds the file back (src/lib/file-digests.ts). No row
    // means not checked yet. Storage keys and hashes only, no personal data.
    id: "0100_file_digests",
    sql: `create table if not exists file_digests (
  file_key text primary key,
  sha256 text not null,
  size bigint not null check (size >= 0),
  checked_at bigint not null,
  status text not null default 'ok' check (status in ('ok', 'mismatch', 'missing'))
);
create index if not exists file_digests_checked on file_digests(checked_at);
alter table file_digests enable row level security;`,
  },
  {
    // The outbox is the send queue (Codex review, phase B item 4; src/lib/mail.ts): `payload` holds the real text, sealed
    // with a key from APP_SECRET, until the email has gone or given up; `idem_key` is the Resend idempotency key, so a
    // retried send can't arrive twice; `optional` marks emails a spam complaint stops. Earlier rows are already final.
    id: "0101_outbox_queue",
    sql: `alter table outbox add column if not exists payload text;
alter table outbox add column if not exists idem_key text;
alter table outbox add column if not exists attempts int not null default 0 check (attempts >= 0);
alter table outbox add column if not exists next_at bigint;
alter table outbox add column if not exists last_attempt_at bigint;
alter table outbox add column if not exists optional int not null default 0 check (optional in (0, 1));
create unique index if not exists outbox_idem_key on outbox(idem_key) where idem_key is not null;
create index if not exists outbox_due on outbox(next_at) where payload is not null;`,
  },
  {
    // An index behind every foreign key (plan B7 item 1, 24 Oct): deleting a user, sender, track or collection, and
    // joins on these columns, no longer scan whole tables as data grows. Additive only. tests/fk-indexes.test.ts fails
    // if a later migration adds a foreign key without one.
    id: "0102_fk_indexes",
    sql: `create index if not exists fk_account_actions_admin_id on account_actions(admin_id);
create index if not exists fk_account_invites_invited_by on account_invites(invited_by);
create index if not exists fk_account_log_actor_id on account_log(actor_id);
create index if not exists fk_account_members_invited_by on account_members(invited_by);
create index if not exists fk_account_notes_admin_id on account_notes(admin_id);
create index if not exists fk_admin_log_admin_id on admin_log(admin_id);
create index if not exists fk_announcements_admin_id on announcements(admin_id);
create index if not exists fk_collection_links_created_by on collection_links(created_by);
create index if not exists fk_events_actor_id on events(actor_id);
create index if not exists fk_events_sender_id_user_id on events(sender_id, user_id);
create index if not exists fk_feature_switches_admin_id on feature_switches(admin_id);
create index if not exists fk_held_replies_author_id on held_replies(author_id);
create index if not exists fk_held_replies_decided_by on held_replies(decided_by);
create index if not exists fk_held_replies_sender_id on held_replies(sender_id);
create index if not exists fk_held_replies_sender_id_account_id on held_replies(sender_id, account_id);
create index if not exists fk_held_replies_track_id on held_replies(track_id);
create index if not exists fk_link_events_track_id on link_events(track_id);
create index if not exists fk_link_events_user_id on link_events(user_id);
create index if not exists fk_link_recipients_added_by on link_recipients(added_by);
create index if not exists fk_link_requests_decided_by on link_requests(decided_by);
create index if not exists fk_link_requests_user_id on link_requests(user_id);
create index if not exists fk_link_sessions_recipient_id on link_sessions(recipient_id);
create index if not exists fk_link_sessions_user_id on link_sessions(user_id);
create index if not exists fk_listens_actor_id on listens(actor_id);
create index if not exists fk_ops_members_invited_by on ops_members(invited_by);
create index if not exists fk_partner_notes_admin_id on partner_notes(admin_id);
create index if not exists fk_plan_requests_decided_by on plan_requests(decided_by);
create index if not exists fk_platform_blocks_admin_id on platform_blocks(admin_id);
create index if not exists fk_site_content_admin_id on site_content(admin_id);
create index if not exists fk_site_content_versions_admin_id on site_content_versions(admin_id);
create index if not exists fk_switches_admin_id on switches(admin_id);
create index if not exists fk_takedowns_admin_id on takedowns(admin_id);
create index if not exists fk_track_comments_user_id on track_comments(user_id);
create index if not exists fk_track_shortlist_user_id on track_shortlist(user_id);
create index if not exists fk_tracks_collection_id_user_id on tracks(collection_id, user_id);
create index if not exists fk_tracks_decided_by on tracks(decided_by);
create index if not exists fk_tracks_sender_id_user_id on tracks(sender_id, user_id);
create index if not exists fk_users_active_collection_id on users(active_collection_id);
create index if not exists fk_users_plan on users(plan);
create index if not exists fk_users_reply_approver_id on users(reply_approver_id);
create index if not exists fk_view_tickets_admin_id on view_tickets(admin_id);
create index if not exists fk_view_tickets_user_id on view_tickets(user_id);`,
  },
  {
    // Hold and scan (plan B10 option 3, owner 26 Oct): when the virus scanner is asleep or can't be reached, a finished
    // upload waits here instead of being refused, and the every-10-minutes job wakes the scanner once for the whole
    // batch. held_analysis is the browser's analysis (duration, bpm, peaks) for when the track is made. Additive only.
    id: "0103_held_uploads",
    sql: `alter table uploads add column if not exists held_at bigint;
alter table uploads add column if not exists held_analysis text;
alter table uploads add column if not exists held_tries integer not null default 0;
create index if not exists uploads_held on uploads(held_at) where held_at is not null;`,
  },
  {
    // Targeted switches (owner, 27 Oct): an optional "who sees it" rule on a feature switch (lib/switch-rules), JSON,
    // null for everyone. Additive only: code without it reads key and on_ as before and its upsert leaves rule alone.
    id: "0104_switch_rules",
    sql: `alter table switches add column if not exists rule text;`,
  },
  {
    // Passkeys (owner, 29 Oct): desk accounts sign in with a passkey, or use one as the two-step step (lib/passkeys).
    // Only the public key is kept; the private key never leaves the person's device or password manager.
    // passkey_challenges holds each one-time challenge for 5 minutes, keyed by the hash of a random id in a cookie;
    // using one deletes it. Neither table is granted to ft_person: only the app's own connection reads them.
    id: "0105_passkeys",
    sql: `create table if not exists passkeys (
  id bigserial primary key,
  user_id bigint not null references users(id) on delete cascade,
  credential_id text not null unique,
  public_key text not null,
  counter bigint not null default 0,
  transports text not null default '[]',
  device_type text not null default 'singleDevice',
  backed_up boolean not null default false,
  name text not null default 'Passkey',
  created_at bigint not null,
  last_used_at bigint
);
create index if not exists passkeys_user on passkeys(user_id);
alter table passkeys enable row level security;
create table if not exists passkey_challenges (
  id_hash text primary key,
  challenge text not null,
  user_id bigint references users(id) on delete cascade,
  purpose text not null,
  expires_at bigint not null
);
create index if not exists fk_passkey_challenges_user_id on passkey_challenges(user_id);
alter table passkey_challenges enable row level security;`,
  },
  {
    // Feedback from a team desk is signed by the teammate who sent it (lib/feedback); user_id stays the desk.
    id: "0106_feedback_actor",
    sql: `alter table contact_messages add column if not exists actor_id bigint references users(id) on delete set null;
create index if not exists fk_contact_messages_actor_id on contact_messages(actor_id);`,
  },
  {
    // A draft-preview pass from ops works once (lib/draft-preview redeemPass): spent passes, by signature hash, until
    // they'd have expired anyway (60 s). Not granted to ft_person: only the app's own connection reads it.
    id: "0107_preview_passes_used",
    sql: `create table if not exists preview_passes_used (
  sig_hash text primary key,
  expires_at bigint not null
);
create index if not exists preview_passes_used_expiry on preview_passes_used(expires_at);
alter table preview_passes_used enable row level security;`,
  },
  {
    // Per-person rules, tighter (security audit, 29 Oct). 0097 let `ft_person` read and change every column of users,
    // and a person may see their teammates' rows, so a query run as a person could have read a teammate's password
    // hash, two-step secret, recovery codes or Google id. Now `ft_person` may read only the columns the app reads about
    // a person (USER_COLUMNS in src/lib/db) and change only their own profile fields; anything else is refused outright.
    // A team desk that FloorTest has suspended is also shut to its teammates here, as currentUser() already does.
    // The "teams" switch stays an app check (lib/account-members teamsOn): it depends on ADMIN_EMAILS, the request's
    // country and the switch's rule, none of which the database holds.
    id: "0108_person_columns",
    sql: `revoke select, update on users from ft_person;
grant select (id, email, name, first_name, last_name, kind, kind_note, tools, links, handle, plan, active_collection_id, role_line, cover_key, page_style, paused_at, pause_until, pause_message, tz, email_verified_at, totp_enabled_at, signin_alerts, identity_status, created_at) on users to ft_person;
grant update (name, first_name, last_name, kind, kind_note, tools, links, role_line, cover_key, page_style, paused_at, pause_until, pause_message, tz, active_collection_id) on users to ft_person;`,
  },
  {
    // Per-person rules and suspended desks (security audit H25, 29 Oct): a team desk that FloorTest has suspended is
    // shut to its teammates in the database too, as currentUser() already does in the app. The person's own desk is
    // unchanged (a suspended person can't sign in). The "teams" switch stays an app check only (teamsOn in
    // lib/account-members): it depends on ADMIN_EMAILS, the request's country and the switch's rule, none of which the
    // database holds, so a copy here would disagree with the app.
    id: "0109_person_suspended_desks",
    sql: `create or replace function ft_desk(desk bigint) returns boolean language sql stable security definer set search_path = public as $$ select desk = ft_person_id() or exists (select 1 from account_members m join users u on u.id = m.account_id where m.account_id = desk and m.user_id = ft_person_id() and u.suspended_at is null) $$;
revoke all on function ft_desk(bigint) from public;
grant execute on function ft_desk(bigint) to ft_person;`,
  },
  {
    // App refresh tokens already swapped for new ones (lib/app-auth), kept until they would have expired. One coming back
    // means it was copied, so that sign-in ends. Holds hashes only; not granted to ft_person, left out of backups.
    id: "0111_app_refresh_spent",
    sql: `create table if not exists app_refresh_spent (
  token_hash text primary key,
  user_id bigint not null references users(id) on delete cascade,
  signed_in_at bigint not null,
  expires_at bigint not null
);
create index if not exists fk_app_refresh_spent_user_id on app_refresh_spent(user_id);
alter table app_refresh_spent enable row level security;`,
  },
  {
    // The ticket between the two sign-in steps (lib/two-step-ticket) becomes a one-time row, like passkey_challenges:
    // the cookie holds a random id, this holds its hash for 5 minutes, and the second step deletes it. Not granted to
    // ft_person, left out of backups.
    id: "0112_two_step_tickets",
    sql: `create table if not exists two_step_tickets (
  id_hash text primary key,
  user_id bigint not null references users(id) on delete cascade,
  expires_at bigint not null
);
create index if not exists fk_two_step_tickets_user_id on two_step_tickets(user_id);
alter table two_step_tickets enable row level security;`,
  },
  {
    // One send, one email (owner, 29 Oct): a track sent with others waits here for its sender's receipt, so every track
    // of the send goes out in one "Delivered" email (lib/send-receipts). Set when the track is saved, cleared when that
    // email is queued; the mail job sends anything still waiting 15 minutes after the send's last track.
    id: "0113_send_receipts",
    sql: `alter table tracks add column if not exists receipt_due_at bigint;
create index if not exists tracks_receipt_due on tracks(receipt_due_at) where receipt_due_at is not null;`,
  },
  {
    // Account emails (sign-in codes, resets, email checks, email changes) are marked when queued (lib/mail): only they may
    // use the last MAIL_RESERVED_SHARE of the day's send limit, so receipts and notifications can't starve them.
    id: "0114_outbox_reserved",
    sql: `alter table outbox add column if not exists reserved int not null default 0 check (reserved in (0, 1));`,
  },
  {
    // Confirm first (H76, 29 Oct): "Email me when it reopens" emails a typed address only to ask it to confirm. The
    // link's key is kept as a hash for 24 hours and works once; an unconfirmed request never gets the reopen email.
    // Requests made before this have no confirmation and stay unsent (the yearly clean-up removes them).
    // sender_links (H78): the /sent link is a random id kept as a hash, so the URL carries no email and a link can be
    // ended early. Holds hashes only; not granted to ft_person, left out of backups.
    id: "0115_reopen_confirm_sender_links",
    sql: `alter table reopen_alerts add column if not exists confirm_hash text;
alter table reopen_alerts add column if not exists confirm_expires_at bigint;
alter table reopen_alerts add column if not exists confirmed_at bigint;
create unique index if not exists reopen_alerts_confirm on reopen_alerts(confirm_hash) where confirm_hash is not null;
create table if not exists sender_links (
  id_hash text primary key,
  email text not null,
  created_at bigint not null,
  expires_at bigint not null,
  revoked_at bigint
);
create index if not exists sender_links_email on sender_links(lower(email));
create index if not exists sender_links_expires on sender_links(expires_at);
alter table sender_links enable row level security;`,
  },
  {
    // The virus scanner's daily budget (audit, 29 Oct; lib/scan-budget): wake-ups and running minutes charged per UTC
    // day to the whole platform ('all') and to each sender (a hash of their mailbox, never the email). Only the app's
    // own connection reads it.
    id: "0116_scanner_budget",
    sql: `create table if not exists scanner_budget (
  day text not null,
  scope text not null,
  wakes integer not null default 0,
  awake_ms bigint not null default 0,
  awake_until bigint not null default 0,
  spent_at bigint,
  primary key (day, scope)
);
alter table scanner_budget enable row level security;`,
  },
  {
    // The email caps count today's sends by status and send time on every email (mail.ts overSharedPart,
    // email-budget mailedToday): without this they read the whole outbox as it grows (audit, 1 Nov). Additive only.
    id: "0117_outbox_status_attempt",
    sql: `create index if not exists outbox_status_attempt on outbox(status, last_attempt_at);`,
  },
  {
    // Per-person rules (B8, 1 Nov): held_replies takes its id from a plain sequence, not an identity column, so
    // ft_person could add the row but not draw its id ("permission denied for sequence"). A member's held reply now
    // runs as the person, so the role may use that one sequence. Grant only; scripts/check-rls.ts fails on the next one.
    id: "0118_person_held_reply_ids",
    sql: `do $$ begin execute format('grant usage on sequence %s to ft_person', pg_get_serial_sequence('held_replies', 'id')); end $$;`,
  },
  {
    // Per-person rules (B8, 1 Nov): the desk finds its share links, their recipients and their requests as the person
    // (lib/share-links.ts, the owner's side). Read only, and only on a collection the person may see (its own policy
    // decides); never the link's fingerprint. Changes stay the app's: they sign listeners out and keep the history.
    id: "0119_person_link_lookups",
    sql: `grant select (id, collection_id, created_by, label, generation, permission, requests_on, requests_paused_at, expires_at, revoked_at, created_at) on collection_links to ft_person;
grant select on link_recipients, link_requests to ft_person;
create policy person_links_read on collection_links for select to ft_person using (exists (select 1 from collections c where c.id = collection_links.collection_id));
create policy person_link_recipients_read on link_recipients for select to ft_person using (exists (select 1 from collection_links l where l.id = link_recipients.link_id));
create policy person_link_requests_read on link_requests for select to ft_person using (exists (select 1 from collection_links l where l.id = link_requests.link_id));`,
  },
  {
    // Hub review of 0119 (1 Nov): a team member sees the desk's collections, so 0119 let them read the desk's links,
    // who they're shared with and the requests to join, though only the owner and admins manage links (the app's
    // requireRole("admin")). Link reads now need ft_desk_admin: the desk's owner, or an admin on its team while the desk
    // isn't suspended. Recipients and requests follow the link. A new migration, not an edit: 0119 may already have run on Preview.
    id: "0120_person_links_admins_only",
    sql: `create or replace function ft_desk_admin(desk bigint) returns boolean language sql stable security definer set search_path = public as $$ select desk = ft_person_id() or exists (select 1 from account_members m join users u on u.id = m.account_id where m.account_id = desk and m.user_id = ft_person_id() and m.role = 'admin' and u.suspended_at is null) $$;
revoke all on function ft_desk_admin(bigint) from public;
grant execute on function ft_desk_admin(bigint) to ft_person;
drop policy if exists person_links_read on collection_links;
create policy person_links_read on collection_links for select to ft_person using (exists (select 1 from collections c where c.id = collection_links.collection_id and ft_desk_admin(c.user_id)));`,
  },
  {
    // Ops → Moderation → Keep (ops server design, 1 Nov): when a staff member reviewed a track and kept it, so search can
    // say "Reviewed by @x" and the moderation queue (only tracks with a real signal: an open takedown claim, a sender
    // blocked by receivers, a late scanner check; owner, 1 Nov) can drop it once kept. Additive only. The index keeps deleting a
    // staff account from scanning every track (tests/fk-indexes.test.ts); only reviewed tracks are in it.
    id: "0121_track_ops_review",
    sql: `alter table tracks add column ops_reviewed_at bigint;
alter table tracks add column ops_reviewed_by bigint references users(id) on delete set null;
create index if not exists tracks_ops_reviewed_by on tracks(ops_reviewed_by) where ops_reviewed_by is not null;`,
  },
  {
    // The one-time feedback ask (1 Nov, lib/feedback-ask): when the person answered it, on their own row, so it's asked
    // once per account on every device. Each feedback item also keeps the sender's window width in CSS px (owner, 1 Nov),
    // shown on ops → Feedback beside the page. Additive only.
    id: "0122_feedback_asked_at_viewport",
    sql: `alter table users add column if not exists feedback_asked_at bigint;
alter table contact_messages add column if not exists viewport int;`,
  },
  {
    // "Not now" on the feedback ask asks once more after 10 further decisions (owner, 1 Nov; lib/feedback-ask): when the
    // person first chose it. A second Not now sets feedback_asked_at like Send. Additive only.
    id: "0123_feedback_snoozed_at",
    sql: `alter table users add column if not exists feedback_snoozed_at bigint;`,
  },
  {
    // Staff verification with reason and proof (owner, 1 Nov): every Verified mark staff add has a record of why and the
    // proof, so other teams can check it. A proposal is pending until someone with "verification.approve" (never its
    // proposer) approves or declines it; a direct verification is written as an approved proposal decided by the same
    // person. One pending proposal per account (the partial unique index). Proof files live in the private bucket under
    // random keys (verification/…), served only through /api/admin/verification-proofs/[id]. Rows go with the account
    // (cascade; their files are queued by accountKeys). The app's own connection only: RLS on, no policies, no grants.
    id: "0124_verification_proposals",
    sql: `create table if not exists verification_proposals (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  proposer_id bigint references users(id) on delete set null,
  source text not null default 'staff' check (source in ('staff', 'own_request')),
  reason text not null check (char_length(reason) between 10 and 500),
  links text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'withdrawn')),
  created_at bigint not null,
  decided_by bigint references users(id) on delete set null,
  decided_at bigint,
  decision_note text not null default ''
);
create unique index if not exists verification_proposals_one_pending on verification_proposals(user_id) where status = 'pending';
create index if not exists verification_proposals_user on verification_proposals(user_id, created_at desc);
create index if not exists verification_proposals_waiting on verification_proposals(created_at) where status = 'pending';
create index if not exists verification_proposals_proposer on verification_proposals(proposer_id) where proposer_id is not null;
create index if not exists verification_proposals_decided_by on verification_proposals(decided_by) where decided_by is not null;
alter table verification_proposals enable row level security;
create table if not exists verification_proofs (
  id bigint generated always as identity primary key,
  proposal_id bigint not null references verification_proposals(id) on delete cascade,
  file_key text not null unique,
  mime text not null check (mime in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  size bigint not null check (size > 0 and size <= 10485760),
  original_name text not null default '',
  created_at bigint not null
);
create index if not exists verification_proofs_proposal on verification_proofs(proposal_id);
alter table verification_proofs enable row level security;
alter table file_reservations drop constraint if exists file_reservations_kind_check;
alter table file_reservations add constraint file_reservations_kind_check check (kind in ('cover', 'collection_art', 'site_image', 'verification_proof'));`,
  },
  {
    // Ops → Moderation's signal queue (ops redesign B, 1 Nov) groups the senders some receiver has blocked: only blocked
    // rows are in this index, so that read never walks every sender. Additive only.
    id: "0125_senders_blocked",
    sql: `create index if not exists senders_blocked on senders(blocked_at) where blocked_at is not null;`,
  },
  {
    // Receipt tokens stored hashed (link-page audit, Safety-reviewed design, 2 Nov): token_hash finds the receipt,
    // token_sealed (AES-256-GCM with the app secret, src/lib/receipt-token.ts) lets the server rebuild the link for later
    // emails and /sent. This step only adds and fills the hash; the app seals old tokens (nightly job and on first read).
    // Expand only: the plain column stays filled this release so a rollback to the previous build works (Safety, 2 Nov).
    id: "0126_receipt_token_hash",
    sql: `alter table tracks add column if not exists token_hash text;
alter table tracks add column if not exists token_sealed text;
alter table tracks alter column token drop not null;
update tracks set token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') where token_hash is null and token is not null;
create unique index if not exists tracks_token_hash on tracks(token_hash);`,
  },
  {
    // Receipt tokens, the contract step (plan B11, after 0126 had been live two nights and every row was sealed): the
    // plain token is cleared where the row's hash and sealed copy are both there and the hash is that token's own, so a
    // copy of the database holds nothing that opens a receipt. Rows without a sealed copy keep theirs for the nightly
    // sealer. The code before this already reads the hash and sealed copy first, so rolling back one release still works.
    id: "0127_receipt_token_clear",
    sql: `update tracks set token = null where token is not null and token_hash is not null and token_sealed is not null and token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex');`,
  },
  {
    // When the sender attached artwork (Safety's review of #431, 4 Nov). Deleting a track clears art_key, so "already
    // has artwork" was answered only while the track lived, which told the sender of a delete. This mark stays through
    // a delete; tracks that have artwork today get their upload time. Additive only.
    id: "0128_track_art_attached",
    sql: `alter table tracks add column if not exists art_attached_at bigint;
update tracks set art_attached_at = created_at where art_attached_at is null and art_key is not null;`,
  },
  {
    // Label and Radio are two account types instead of one "Label / Radio" (owner, 5 Nov). Existing Label / Radio accounts
    // become Label (they were "label" before 0095); a radio account picks Radio in Settings. A feature-switch rule that
    // named Label / Radio names both new types too. Expand only: the database still accepts 'label_radio' and rules keep
    // it, so the release before this one still runs. Rolling back is safe only to a release with #438 (switch rules fail
    // closed): there a stored rule naming only label or radio reaches nobody, and a switch form or announcement filter
    // from this release is refused or reaches nobody, never everyone. Once this is live, never roll back past #438.
    // Runs once; the switches update skips rules that already name radio, so a second run changes nothing. A later
    // contract step remaps any label_radio written during a rollback and drops it from the constraint and rules.
    id: "0129_split_label_radio",
    sql: `alter table users drop constraint if exists users_kind_check;
alter table users add constraint users_kind_check check (kind in ('dj', 'producer_dj', 'ar', 'label', 'radio', 'label_radio', 'artist', 'curator', 'music_pro'));
update users set kind = 'label' where kind = 'label_radio';
update switches set rule = replace(rule, '"label_radio"', '"label_radio","label","radio"') where rule like '%"label_radio"%' and rule not like '%"radio"%';`,
  },
  {
    // Visit counts (owner, 5 Nov): in-house, per day, how many visits and page views each page had, from which country
    // (Vercel's header), which site or utm_source, and which device. Counts only: no IP, cookie, account or visitor id.
    // link_owner is the receiver whose receiving link (/handle) was visited, so Ops sees whose link gets traffic; it goes
    // with the account.
    id: "0130_visit_counts",
    sql: `create table if not exists visit_counts (
  day text not null,
  kind text not null check (kind in ('visit', 'view')),
  page text not null,
  link_owner bigint references users(id) on delete cascade,
  country text not null default '',
  source text not null default '',
  device text not null default '',
  n int not null default 1
);
create unique index if not exists visit_counts_key on visit_counts(day, kind, page, (coalesce(link_owner, 0)), country, source, device);
create index if not exists visit_counts_owner on visit_counts(link_owner, day) where link_owner is not null;
alter table visit_counts enable row level security;`,
  },
  {
    // A personal beta invite is used once and lasts 14 days (owner, 5 Nov). Before, "used" was only "an account holds
    // this code", so deleting that account brought the invite back to life, and an unused one never expired. Invites
    // already used (by their code, or by their email signing up any other way) are marked now. Ones still waiting get
    // 14 days from when they were sent (owner, 5 Nov): an invite whose account was deleted before this left no trace,
    // so counting from today would have revived it. Shared codes (no email) keep no expiry: they open nothing while
    // sign-up is closed. Email
    // confirmation links now last 48 hours, like an email-change link; ones already sent get 48 hours from today.
    id: "0131_invite_used_expires",
    sql: `alter table invites add column if not exists used_at bigint;
alter table invites add column if not exists expires_at bigint;
update invites i set used_at = coalesce((select min(u.created_at) from users u where u.invite_code = i.code), (extract(epoch from now()) * 1000)::bigint)
  where i.email is not null and i.used_at is null
    and (exists (select 1 from users u where u.invite_code = i.code) or exists (select 1 from users u where lower(u.email) = lower(i.email)));
update invites set expires_at = coalesce(sent_at, created_at) + 1209600000
  where email is not null and expires_at is null and used_at is null;
alter table users add column if not exists email_verify_sent_at bigint;
update users set email_verify_sent_at = (extract(epoch from now()) * 1000)::bigint where email_verify_token is not null and email_verify_sent_at is null;`,
  },
  {
    // Per-person rules, Settings (B8, Backend slice 1, 5 Nov): the owner's own alert and contact choices are saved as the
    // person, so the person role may write these columns on its own row only (person_users_own). Consent times are the
    // person's own record. Never granted: plan, email, handle, identity_*, suspended_at, extra_seats, reply_* or anything
    // to do with money or verification. The person can't read the consent times (teammates see the row), so the app works
    // them out. Also taken back from 0108: cover_key (a storage key the public cover route serves, so it must only ever be
    // set by the upload flow) and active_collection_id (routing, which the app checks is the desk's own collection);
    // no person path writes either (Safety review of #448, 5 Nov).
    id: "0132_person_settings",
    sql: `grant update (notify_submissions, digest_hour, quiet_start, quiet_end, notify_alerts, notify_product, notify_marketing, product_consent_at, marketing_consent_at) on users to ft_person;
revoke update (cover_key, active_collection_id) on users from ft_person;`,
  },
  {
    // Per-person rules, plan requests (B8, Backend slice 2, 5 Nov): the owner files, withdraws and sees their own desk's
    // request as the person. They read only what the plan pages show; they file one only as waiting (status keeps its
    // default) and change one only from waiting to withdrawn. Deciding it (status, granted plan, decision) stays ops'.
    id: "0133_person_plan_requests",
    sql: `grant select (id, user_id, plan, status, created_at) on plan_requests to ft_person;
grant insert (user_id, plan, kind, org, link, volume, note, created_at) on plan_requests to ft_person;
grant update (status) on plan_requests to ft_person;
create policy person_plan_requests_read on plan_requests for select to ft_person using (user_id = ft_person_id());
create policy person_plan_requests_file on plan_requests for insert to ft_person with check (user_id = ft_person_id() and status = 'pending');
create policy person_plan_requests_withdraw on plan_requests for update to ft_person using (user_id = ft_person_id() and status = 'pending') with check (user_id = ft_person_id() and status = 'withdrawn');`,
  },
  {
    // Per-person rules, Settings follow-ups (Safety reviews of #448 and #453, 5–6 Nov). Consent times are a legal record,
    // so only the database sets them, in the same statement that changes the choice: kept while consent was already given,
    // set now when it's newly given, cleared when taken back. Any time a statement tries to write itself is ignored (the
    // trigger also fires on the time columns), whoever writes it, and the person role can't write the time columns at
    // all. Two saves racing can no longer bring back an old time. The public page and pause fields go back to the app
    // only: no person path writes them, and writing links as the person would skip the Verified reset
    // (scripts/check-rls.ts fails if any of these come back).
    id: "0134_person_settings_followups",
    // The function stays on one line: the migration runner splits statements at a semicolon followed by a newline.
    sql: `create or replace function ft_consent_times() returns trigger language plpgsql set search_path = public as $$ begin new.product_consent_at := case when new.notify_product = 1 then case when old.notify_product = 1 then coalesce(old.product_consent_at, (extract(epoch from clock_timestamp()) * 1000)::bigint) else (extract(epoch from clock_timestamp()) * 1000)::bigint end end; new.marketing_consent_at := case when new.notify_marketing = 1 then case when old.notify_marketing = 1 then coalesce(old.marketing_consent_at, (extract(epoch from clock_timestamp()) * 1000)::bigint) else (extract(epoch from clock_timestamp()) * 1000)::bigint end end; return new; end $$;
drop trigger if exists users_consent_times on users;
create trigger users_consent_times before update of notify_product, notify_marketing, product_consent_at, marketing_consent_at on users for each row execute function ft_consent_times();
revoke update (product_consent_at, marketing_consent_at, links, role_line, page_style, paused_at, pause_until, pause_message) on users from ft_person;`,
  },
  {
    // Email delivery log (owner, 6 Nov: emails that arrived showed only "Bounced"): when Resend first reported the email
    // delivered, so a later bounce (often a forwarded copy) can't hide that, and the bounce reason on the email itself.
    // Additive only. Numbered 0136: 0132 is Settings (#448), 0133 plan requests and 0134 the Settings follow-ups (#453), 0135 Build's onboarding tour (#451).
    id: "0136_outbox_delivery_detail",
    sql: `alter table outbox add column if not exists delivered_at bigint;
alter table outbox add column if not exists delivery_detail text not null default '';`,
  },
  {
    // The first-visit tour (owner, 6 Nov: "a tour on what FloorTest is when people get onboarded"): when this person
    // closed or finished it, on their own row (a teammate gets their own). Accounts that exist today are marked as
    // having seen it, so the tour opens only for people who join from now on; everyone can open How FloorTest works.
    // Additive only: code before this never reads it. (0132 is #448's; 0133 and 0134 are Backend's B8 slice 2, agreed 6 Nov.)
    id: "0135_tour_seen",
    sql: `alter table users add column if not exists tour_seen_at bigint;
update users set tour_seen_at = (extract(epoch from now()) * 1000)::bigint where tour_seen_at is null;`,
  },
  {
    // Per-person rules, follow-ups from Safety's reviews of #453 and #459 (6 Nov). A plan request's time is the database's,
    // so a person can't back-date one up ops' queue: a BEFORE INSERT trigger stamps created_at and ignores any value the
    // person sends (the app's own connection, which seeds, tests and restores, may still set it).
    // The insert grant on created_at stays, so code that still sends it (the build before this one, during a deploy or
    // after a rollback) keeps working. Consent times come only from the database at sign-up too: the consent trigger also
    // runs on INSERT (a time only when the choice is yes). Functions stay on one line: the migration runner splits
    // statements at a semicolon and newline.
    id: "0137_person_followups",
    sql: `alter table plan_requests alter column created_at set default ((extract(epoch from clock_timestamp()) * 1000)::bigint);
create or replace function ft_stamp_created_at() returns trigger language plpgsql set search_path = public as $$ begin if current_user = 'ft_person' or new.created_at is null then new.created_at := (extract(epoch from clock_timestamp()) * 1000)::bigint; end if; return new; end $$;
drop trigger if exists plan_requests_created_at on plan_requests;
create trigger plan_requests_created_at before insert on plan_requests for each row execute function ft_stamp_created_at();
create or replace function ft_consent_times() returns trigger language plpgsql set search_path = public as $$ begin if tg_op = 'INSERT' then new.product_consent_at := case when new.notify_product = 1 then (extract(epoch from clock_timestamp()) * 1000)::bigint end; new.marketing_consent_at := case when new.notify_marketing = 1 then (extract(epoch from clock_timestamp()) * 1000)::bigint end; return new; end if; new.product_consent_at := case when new.notify_product = 1 then case when old.notify_product = 1 then coalesce(old.product_consent_at, (extract(epoch from clock_timestamp()) * 1000)::bigint) else (extract(epoch from clock_timestamp()) * 1000)::bigint end end; new.marketing_consent_at := case when new.notify_marketing = 1 then case when old.notify_marketing = 1 then coalesce(old.marketing_consent_at, (extract(epoch from clock_timestamp()) * 1000)::bigint) else (extract(epoch from clock_timestamp()) * 1000)::bigint end end; return new; end $$;
drop trigger if exists users_consent_times_insert on users;
create trigger users_consent_times_insert before insert on users for each row execute function ft_consent_times();`,
  },
  {
    // Sign-in audit M4 (6 Nov): one emailed sign-in code per device, not per account, so someone asking for codes with
    // another person's email can't replace the code that person is about to type. Each row belongs to the browser that
    // asked (a random value in a cookie, stored here as a hash). A new table rather than a changed key on login_codes:
    // the build before this one keeps using login_codes during a deploy or after a rollback, untouched.
    id: "0138_sign_in_codes",
    sql: `create table if not exists sign_in_codes (
  user_id bigint not null references users(id) on delete cascade,
  requester text not null,
  code_hash text not null,
  attempts int not null default 0,
  expires_at bigint not null,
  created_at bigint not null,
  primary key (user_id, requester)
);
create index if not exists sign_in_codes_expires on sign_in_codes(expires_at);
alter table sign_in_codes enable row level security;`,
  },
  {
    // An old link used to forward and stay reserved for the same 14 days. Now it forwards for 14 and stays reserved for
    // the account for 365. Names still held when this runs get the longer reservation, counted from when they were given up.
    id: "0139_handle_forward_until",
    sql: `alter table handle_history add column forward_until bigint not null default 0;
update handle_history set forward_until = expires_at;
update handle_history set expires_at = created_at + 31536000000
  where expires_at > (extract(epoch from now()) * 1000)::bigint;`,
  },
  {
    // Invite codes and newsletter tokens stored as hashes (owner, 11 Nov; open since the 5 Nov scan). The expand step:
    // new columns only, filled from the plain values, which stay where they are (no row's data is rewritten here).
    // The app now finds invites by code_hash and subscribers by token_hash, and new rows store only the hash; clearing
    // the old plain values is a later migration, on the owner's yes. code_hint is the last 4 characters, for Ops to show;
    // outbox_id is the invite's email, since its stored copy now hides the code. The hash is the same SHA-256 hex as
    // src/lib/token-hash.ts, of the code as stored (capitals).
    id: "0140_hash_invites_newsletter",
    sql: `alter table invites add column if not exists code_hash text;
alter table invites add column if not exists code_hint text not null default '';
alter table invites add column if not exists outbox_id bigint;
update invites set code_hash = encode(sha256(convert_to(code, 'UTF8')), 'hex') where code_hash is null;
update invites set code_hint = right(code, 4) where code_hint = '';
create unique index if not exists invites_code_hash on invites(code_hash);
alter table newsletter_subscribers add column if not exists token_hash text;
update newsletter_subscribers set token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') where token_hash is null;
create unique index if not exists newsletter_subscribers_token_hash on newsletter_subscribers(token_hash);`,
  },
  {
    // Projects (owner, 13 Nov): a person's own tracks, kept until they delete them. Not desk tracks: never in the Review
    // Queue, never expired by the nightly clean-up, and their own allowance per plan (plans.library_limit; the values
    // copy track_limit until the owner sets them). Files are queued for deletion with the row (src/lib/library.ts) and
    // by accountKeys when the account goes (rows cascade). As the person, only on a desk they may work (ft_desk, as tracks):
    // they read, rename, move and delete; rows are added by the app after the upload checks. Folders (owner, 13 Nov:
    // "folders like collections"): deleting one leaves its tracks in Projects, outside any folder. Additive only.
    id: "0141_library_tracks",
    sql: `create table if not exists library_folders (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  created_at bigint not null
);
create index if not exists library_folders_user on library_folders(user_id, created_at);
alter table library_folders enable row level security;
grant select, insert, update, delete on library_folders to ft_person;
create policy person_library_folders on library_folders for all to ft_person using (ft_desk(user_id)) with check (ft_desk(user_id));
create table if not exists library_tracks (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  artist text not null default '' check (char_length(artist) <= 200),
  genre text not null default '' check (char_length(genre) <= 60),
  file_key text not null unique,
  original_name text not null default '',
  mime text not null check (mime in ('audio/wav', 'audio/mpeg')),
  size bigint not null check (size > 0),
  duration double precision,
  bpm double precision,
  peaks text,
  upload_ref text unique,
  folder_id bigint references library_folders(id) on delete set null,
  created_at bigint not null
);
create index if not exists library_tracks_user on library_tracks(user_id, created_at desc);
create index if not exists library_tracks_folder on library_tracks(folder_id);
alter table library_tracks enable row level security;
grant select, delete on library_tracks to ft_person;
grant update (title, artist, folder_id) on library_tracks to ft_person;
create policy person_library_tracks on library_tracks for all to ft_person using (ft_desk(user_id)) with check (ft_desk(user_id));
alter table plans add column if not exists library_limit int not null default 20 check (library_limit >= 0);
update plans set library_limit = track_limit where track_limit > 20;`,
  },
  {
    // Safety review of #519: a project's only changeable field is its name, and a track can only point at a project
    // on its own desk (same pattern as tracks_collection_same_desk in 0105).
    id: "0142_library_same_desk",
    sql: `revoke update on library_folders from ft_person;
grant update (name) on library_folders to ft_person;
alter table library_folders add constraint library_folders_id_desk unique (id, user_id);
alter table library_tracks drop constraint if exists library_tracks_folder_id_fkey;
alter table library_tracks add constraint library_tracks_folder_same_desk foreign key (folder_id, user_id) references library_folders(id, user_id) on delete set null (folder_id);
create index if not exists library_tracks_folder_desk on library_tracks(folder_id, user_id);`,
  },
  {
    // library_tracks_folder_desk (0142) starts with folder_id, so the single-column index is redundant.
    id: "0143_library_folder_index",
    sql: `drop index if exists library_tracks_folder;`,
  },
  {
    // Ops → Leave beta (Safety, 13 Nov): the owner-set checklist a site-wide switch waits on (billing waits on card
    // payments and the lawyer's renewal wording). Who marked it and when also goes to admin_log. Additive only.
    id: "0144_launch_checks",
    sql: `create table if not exists launch_checks (
  key text primary key,
  done_ int not null check (done_ in (0, 1)),
  admin_id bigint references users(id) on delete set null,
  updated_at bigint not null
);
create index if not exists fk_launch_checks_admin_id on launch_checks(admin_id);
alter table launch_checks enable row level security;`,
  },
  {
    // Ops → Notices (Desk, 13 Nov): a short notice of upcoming work, shown as a strip on the signed-in dashboard from
    // show_from until hide_after (or until ended early). Plain text only; the link is a path on FloorTest. 0143 is
    // Backend's (#526) and 0144 Build's launch_checks (#529). Additive only. notice_dismissals keeps "closed" on the server,
    // so a closed notice is never rendered (no flash, every device).
    id: "0145_site_notices",
    sql: `create table if not exists site_notices (
  id bigint generated always as identity primary key,
  title text not null check (char_length(title) between 1 and 80),
  detail text not null default '' check (char_length(detail) <= 200),
  href text not null default '' check (char_length(href) <= 200),
  show_from bigint not null,
  starts_at bigint not null,
  ends_at bigint not null,
  hide_after bigint not null,
  ended_at bigint,
  admin_id bigint references users(id) on delete set null,
  created_at bigint not null,
  updated_at bigint not null,
  check (show_from <= starts_at and starts_at < ends_at and ends_at <= hide_after)
);
create index if not exists site_notices_hide_after on site_notices(hide_after);
create index if not exists fk_site_notices_admin_id on site_notices(admin_id);
alter table site_notices enable row level security;
-- Who closed which notice (Desk, 13 Nov): the person's own rows, written as them; the owner comes from the session.
create table if not exists notice_dismissals (
  user_id bigint not null default ft_person_id() references users(id) on delete cascade,
  notice_id bigint not null references site_notices(id) on delete cascade,
  created_at bigint not null,
  primary key (user_id, notice_id)
);
create index if not exists fk_notice_dismissals_notice_id on notice_dismissals(notice_id);
alter table notice_dismissals enable row level security;
grant select, insert on notice_dismissals to ft_person;
create policy person_notice_dismissals on notice_dismissals for all to ft_person using (user_id = ft_person_id()) with check (user_id = ft_person_id());`,
  },
  {
    // Getting started on the Floor (Desk, 13 Nov): when the person first copied or shared their link or share card, so
    // the "Share your link" step ticks itself off. Set once, on their own row, by the app. Additive only. 0143 is
    // Backend's (#526), 0144 Build's launch_checks (#529), 0145 Build's site_notices (#533).
    id: "0146_link_shared_at",
    sql: `alter table users add column if not exists link_shared_at bigint;`,
  },
  {
    // Terms acceptance records (Research brief, owner 15 Nov): each Terms version's exact text is archived once, by its
    // hash; each tick is a row against the account, or against the sender's confirmed email when there is no account.
    // Kept as proof (owner, 15 Nov): an account's rows outlive the account by 6 years (user_id goes, the clean-up stamps
    // account_deleted_at); a sender's rows go 6 years after the tick. Rows hold only name, email, version, time, hash.
    id: "0147_terms_acceptance",
    sql: `create table if not exists terms_versions (
  hash text primary key,
  version text not null,
  body text not null,
  created_at bigint not null
);
create table if not exists terms_acceptances (
  id bigserial primary key,
  kind text not null check (kind in ('account', 'sender')),
  user_id bigint references users(id) on delete set null,
  email text not null,
  version text not null,
  hash text not null references terms_versions(hash),
  name text not null default '',
  accepted_at bigint not null,
  pdf_sent_at bigint,
  pdf_outbox_id bigint,
  account_deleted_at bigint,
  check (kind = 'account' or (user_id is null and account_deleted_at is null))
);
create index if not exists terms_acceptances_user on terms_acceptances (user_id, accepted_at desc) where user_id is not null;
create index if not exists terms_acceptances_email on terms_acceptances (email, accepted_at desc) where kind = 'sender';
create index if not exists terms_acceptances_expiry on terms_acceptances (kind, account_deleted_at, accepted_at);
create index if not exists terms_acceptances_hash on terms_acceptances (hash);
alter table terms_versions enable row level security;
alter table terms_acceptances enable row level security;`,
  },
  {
    // Brings a database that ran an early draft of 0147 to 0147's final shape (Safety, 15 Nov): the shared preview
    // database applied the draft from a branch preview build before 0147 changed. Additive and idempotent: a no-op on
    // a database that ran the final 0147 (production never ran either). The only row change fills an account row's
    // empty email from its account and sets kind from user_id; nothing is deleted. Each DO block stays on one line
    // (the runner splits on ";" at line end).
    id: "0148_terms_acceptance_reconcile",
    sql: `alter table terms_acceptances add column if not exists kind text;
alter table terms_acceptances add column if not exists pdf_outbox_id bigint;
alter table terms_acceptances add column if not exists account_deleted_at bigint;
do $$ declare c record; begin for c in select conname from pg_constraint where conrelid = 'terms_acceptances'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%<>%' loop execute format('alter table terms_acceptances drop constraint %I', c.conname); end loop; end $$;
update terms_acceptances a set email = u.email from users u where a.email is null and a.user_id = u.id;
update terms_acceptances set kind = case when user_id is null then 'sender' else 'account' end where kind is null;
alter table terms_acceptances alter column kind set not null;
do $$ begin if not exists (select 1 from terms_acceptances where email is null) then alter table terms_acceptances alter column email set not null; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conrelid = 'terms_acceptances'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%''sender''%' and pg_get_constraintdef(oid) not like '%account_deleted_at%') then alter table terms_acceptances add constraint terms_acceptances_kind_check check (kind in ('account', 'sender')); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conrelid = 'terms_acceptances'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%account_deleted_at%') then alter table terms_acceptances add constraint terms_acceptances_sender_check check (kind = 'account' or (user_id is null and account_deleted_at is null)); end if; end $$;
do $$ declare c record; begin for c in select conname from pg_constraint where conrelid = 'terms_acceptances'::regclass and contype = 'f' and confrelid = 'users'::regclass and confdeltype <> 'n' loop execute format('alter table terms_acceptances drop constraint %I', c.conname); execute 'alter table terms_acceptances add constraint terms_acceptances_user_id_fkey foreign key (user_id) references users(id) on delete set null'; end loop; end $$;
do $$ begin if exists (select 1 from pg_indexes where tablename = 'terms_acceptances' and indexname = 'terms_acceptances_email' and indexdef not like '%sender%') then drop index terms_acceptances_email; end if; end $$;
create index if not exists terms_acceptances_email on terms_acceptances (email, accepted_at desc) where kind = 'sender';
create index if not exists terms_acceptances_expiry on terms_acceptances (kind, account_deleted_at, accepted_at);
create index if not exists terms_acceptances_hash on terms_acceptances (hash);`,
  },
  {
    // Deleted accounts (owner, 15 Nov): a deletion switches the account off at once (deletion_requested_at, with the same
    // time in suspended_at, so every "not suspended" check already shuts it out) and purges it after 14 days unless the
    // owner signs in to restore it. Restoring needs a fresh, fully verified sign-in that leads only to /restore
    // (restore_tickets, hashed, short-lived). At the purge, a minimal evidence record is kept 6 years (account_evidence:
    // no audio, file keys, passwords or tokens). A super admin's legal hold stops both the purge and the expiry.
    // Additive only: new columns and tables, nothing dropped or rewritten.
    id: "0150_deleted_accounts",
    sql: `alter table users add column if not exists deletion_requested_at bigint;
alter table users add column if not exists legal_hold_at bigint;
alter table users add column if not exists legal_hold_reason text not null default '';
create index if not exists users_deletion_due on users (deletion_requested_at) where deletion_requested_at is not null;
create table if not exists restore_tickets (
  id_hash text primary key,
  user_id bigint not null references users(id) on delete cascade,
  expires_at bigint not null
);
create index if not exists restore_tickets_user on restore_tickets (user_id);
create table if not exists account_evidence (
  user_id bigint primary key,
  name text not null,
  email text not null,
  handle text not null,
  account_created_at bigint,
  deletion_requested_at bigint not null,
  purged_at bigint not null,
  keep_from bigint not null,
  record text not null,
  legal_hold_at bigint,
  legal_hold_reason text not null default ''
);
create index if not exists account_evidence_expiry on account_evidence (keep_from) where legal_hold_at is null;
alter table restore_tickets enable row level security;
alter table account_evidence enable row level security;`,
  },
  {
    // Folders to organise callouts and projects (owner, 16 Nov, in the Desk: "A"): a desk's callout folders hold only
    // callouts, its project folders only projects, never both. One level, private to the desk. Each link is a composite
    // foreign key (folder, desk, kind), so the database itself refuses a folder of another desk or of the other kind on
    // any path; deleting a folder unfiles what was in it (SET NULL on the folder column only). As the person: a folder's
    // only changeable field is its name (as library_folders, 0142). Additive only: new table,
    // new nullable columns and constants, nothing dropped or rewritten; old code ignores them.
    id: "0151_desk_folders",
    sql: `create table if not exists desk_folders (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  kind text not null check (kind in ('callout', 'project')),
  name text not null check (char_length(name) between 1 and 60),
  created_at bigint not null,
  unique (id, user_id, kind)
);
create index if not exists desk_folders_user on desk_folders(user_id, kind, created_at);
alter table desk_folders enable row level security;
grant select, insert, delete on desk_folders to ft_person;
grant update (name) on desk_folders to ft_person;
create policy person_desk_folders on desk_folders for all to ft_person using (ft_desk(user_id)) with check (ft_desk(user_id));
alter table collections add column if not exists desk_folder_id bigint;
alter table collections add column if not exists desk_folder_kind text not null default 'callout' check (desk_folder_kind = 'callout');
alter table collections add constraint collections_folder_fk foreign key (desk_folder_id, user_id, desk_folder_kind) references desk_folders(id, user_id, kind) on delete set null (desk_folder_id);
create index if not exists collections_folder on collections(desk_folder_id, user_id, desk_folder_kind) where desk_folder_id is not null;
alter table library_folders add column if not exists desk_folder_id bigint;
alter table library_folders add column if not exists desk_folder_kind text not null default 'project' check (desk_folder_kind = 'project');
alter table library_folders add constraint library_folders_folder_fk foreign key (desk_folder_id, user_id, desk_folder_kind) references desk_folders(id, user_id, kind) on delete set null (desk_folder_id);
create index if not exists library_folders_folder on library_folders(desk_folder_id, user_id, desk_folder_kind) where desk_folder_id is not null;
grant update (desk_folder_id) on library_folders to ft_person;`,
  },
  {
    // Owner, 16 Nov: owners and A&R / Admins run callouts by their role; a Member only once an owner or admin ticks
    // them. Additive: everyone starts unticked. The person role keeps select only on account_members, so nobody can
    // tick themselves from the database; the tick is changed by the app connection after its own checks.
    // The revoke is belt and braces: ft_person was already select-only on account_members.
    id: "0154_member_callouts",
    sql: `alter table account_members add column if not exists callouts boolean not null default false;
revoke update on account_members from ft_person;`,
  },
  {
    // Search that forgives typos and ranks the closest match first (owner, 17 Nov: "In-house pg_trgm"), in our own
    // database: nothing leaves it. The extension in public (on ft_person's search_path, so searches under asPerson can
    // call it) and trigram indexes on the fields the top bar searches, so `<%` and LIKE use an index, not a scan.
    // Additive only: no table, column or grant changes. Plain CREATE INDEX blocks writes while it builds: fine at
    // today's size. Independent of 0152/0153/0154: the runner applies any id not yet in schema_migrations, in list order.
    id: "0155_search_trgm",
    sql: `create extension if not exists pg_trgm with schema public;
create index if not exists tracks_title_trgm on tracks using gin (lower(title) gin_trgm_ops);
create index if not exists tracks_artist_trgm on tracks using gin (lower(artist) gin_trgm_ops);
create index if not exists tracks_genre_trgm on tracks using gin (lower(coalesce(genre, '')) gin_trgm_ops);
create index if not exists senders_name_trgm on senders using gin (lower(name) gin_trgm_ops);`,
  },
  {
    // A cover the owner chooses for a project or a folder (owner, 19 Nov: "Change cover"). Additive: one nullable column
    // on each table and one more kind of reserved upload. The cover route writes it as the app (like collections.art_key),
    // so ft_person gets no new update grant; its existing select grant lets the desk read it under row-level security.
    id: "0156_folder_art",
    sql: `alter table library_folders add column if not exists art_key text;
alter table desk_folders add column if not exists art_key text;
alter table file_reservations drop constraint if exists file_reservations_kind_check;
alter table file_reservations add constraint file_reservations_kind_check check (kind in ('cover', 'collection_art', 'site_image', 'verification_proof', 'folder_art'));`,
  },
  {
    // Queues a project's or folder's old cover for deletion in the same transaction that replaces, removes or deletes
    // it (Safety, 19 Nov), so a crash before the route deletes the file can't orphan it; the caller then drains the
    // queue. Only keys under folder-art/ are queued: the function runs as its owner, and must not let a person-role
    // session queue any other file. Idempotent, and 0156 stays as applied.
    id: "0157_folder_art_queue",
    sql: `create or replace function ft_queue_folder_art() returns trigger language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$ begin if old.art_key like 'folder-art/%' and (tg_op = 'DELETE' or new.art_key is distinct from old.art_key) then insert into public.storage_deletions (file_key, reason, created_at) values (old.art_key, tg_table_name || ' cover ' || lower(tg_op), (extract(epoch from clock_timestamp()) * 1000)::bigint) on conflict (file_key) do nothing; end if; return null; end $$;
revoke execute on function ft_queue_folder_art() from public;
drop trigger if exists library_folders_art_gone on library_folders;
create trigger library_folders_art_gone after update of art_key or delete on library_folders for each row execute function ft_queue_folder_art();
drop trigger if exists desk_folders_art_gone on desk_folders;
create trigger desk_folders_art_gone after update of art_key or delete on desk_folders for each row execute function ft_queue_folder_art();`,
  },
  {
    // Owner, 20 Nov (board #25): folders are the owner's and A&R / Admins' to change, as the app already says; a Member
    // reads them. 0151 let anyone on the desk write them as the person. Brings the 16 Nov 0153 narrowing (branch
    // backend/folder-art, never on main) under a new id. Every name is dropped first, so it runs the same on a database
    // that already has 0153's policies (the shared preview) and on one that has only 0151's.
    id: "0158_desk_folders_admin_writes",
    sql: `drop policy if exists person_desk_folders on desk_folders;
drop policy if exists person_desk_folders_read on desk_folders;
drop policy if exists person_desk_folders_insert on desk_folders;
drop policy if exists person_desk_folders_update on desk_folders;
drop policy if exists person_desk_folders_delete on desk_folders;
create policy person_desk_folders_read on desk_folders for select to ft_person using (ft_desk(user_id));
create policy person_desk_folders_insert on desk_folders for insert to ft_person with check (ft_desk_admin(user_id));
create policy person_desk_folders_update on desk_folders for update to ft_person using (ft_desk_admin(user_id)) with check (ft_desk_admin(user_id));
create policy person_desk_folders_delete on desk_folders for delete to ft_person using (ft_desk_admin(user_id));`,
  },
  {
    // Board #176 (Safety): "No thanks" on a waitlist invite keeps that address off the waitlist, so nobody can list it
    // again and get it invited twice. Only the waitlist reads it: account and sign-in email are never affected. Holds a
    // keyed HMAC of the normalised email (APP_SECRET), never the address. Additive; 0159–0161 are held by other branches.
    id: "0162_waitlist_declined",
    sql: `create table if not exists waitlist_declined (
  email_hash text primary key check (length(email_hash) = 64),
  created_at bigint not null
);
alter table waitlist_declined enable row level security;`,
  },
  {
    // Board #169 (owner, 27 Nov: "waitlist retention: delete on account creation, otherwise 12 months after joining";
    // "waitlist numbers: 1"). A waitlist row is deleted when that email signs up, so the account keeps only when it
    // joined, when it was invited and where it came from, for Admin Growth and Metrics. Not granted to ft_person:
    // only the server reads them (Safety). Additive; the update copies what people who already signed up had, before
    // the nightly sweep removes their waitlist rows.
    id: "0163_users_waitlist_history",
    sql: `alter table users add column if not exists waitlist_joined_at bigint;
alter table users add column if not exists waitlist_invited_at bigint;
alter table users add column if not exists waitlist_source text not null default '';
update users u set waitlist_joined_at = w.created_at, waitlist_invited_at = w.invited_at, waitlist_source = left(w.source, 200)
  from waitlist w where lower(w.email) = lower(u.email) and u.waitlist_joined_at is null;`,
  },
  {
    // Owner, 6 Dec ("1, switch it on"): the same-desk keys from 0105 were added NOT VALID, so they checked new rows
    // only. Validating them makes the database vouch for every existing row too (a track's sender and callout, an
    // event's sender, a held reply's sender, all on the same desk). Checks only: no data changes, no drops.
    id: "0164_validate_same_desk",
    sql: `alter table tracks validate constraint tracks_sender_same_desk;
alter table tracks validate constraint tracks_collection_same_desk;
alter table events validate constraint events_sender_same_desk;
alter table held_replies validate constraint held_replies_sender_same_desk;`,
  },  {
    // Sending music from Projects (board #398; Safety design clear, 7 Dec): a link the account holder makes for one track,
    // project or project folder. Only a hash of the link is kept. The tracks it covered at the start are listed, so it can
    // only shrink. Owner-only rules (not teammates). Plays are logged without addresses and deleted after a few days.
    id: "0165_music_links",
    sql: `create table if not exists music_links (
  id bigint generated always as identity primary key,
  id_hash text not null unique,
  user_id bigint not null default ft_person_id() references users(id) on delete cascade,
  kind text not null check (kind in ('track', 'project', 'folder')),
  item_id bigint not null,
  from_name text not null default '' check (char_length(from_name) <= 60),
  message text not null default '' check (char_length(message) <= 280),
  allow_download boolean not null default false,
  created_at bigint not null,
  expires_at bigint not null,
  revoked_at bigint,
  opens integer not null default 0,
  plays integer not null default 0,
  downloads integer not null default 0,
  plays_day integer,
  plays_today integer not null default 0
);
create index if not exists music_links_user on music_links(user_id, created_at desc);
alter table music_links enable row level security;
grant select (id, user_id, kind, item_id, from_name, message, allow_download, created_at, expires_at, revoked_at, opens, plays, downloads, plays_day, plays_today) on music_links to ft_person;
grant insert (id_hash, kind, item_id, from_name, message, allow_download, created_at, expires_at) on music_links to ft_person;
-- revoked_at is set only by cancel (under the owner rule); nothing in the app clears it, so a cancelled link never comes back.
grant update (expires_at, revoked_at, from_name) on music_links to ft_person;
create policy person_music_links on music_links for all to ft_person using (user_id = ft_person_id()) with check (user_id = ft_person_id());
create table if not exists music_link_tracks (
  link_id bigint not null references music_links(id) on delete cascade,
  track_id bigint not null references library_tracks(id) on delete cascade,
  position integer not null,
  primary key (link_id, track_id)
);
create index if not exists music_link_tracks_track on music_link_tracks(track_id);
alter table music_link_tracks enable row level security;
grant select, insert on music_link_tracks to ft_person;
create policy person_music_link_tracks on music_link_tracks for all to ft_person using (exists (select 1 from music_links l where l.id = link_id and l.user_id = ft_person_id())) with check (exists (select 1 from music_links l where l.id = link_id and l.user_id = ft_person_id()));
create table if not exists music_link_events (
  id bigint generated always as identity primary key,
  link_id bigint not null references music_links(id) on delete cascade,
  kind text not null check (kind in ('created', 'extended', 'edited', 'cancelled')),
  at bigint not null
);
create index if not exists music_link_events_link on music_link_events(link_id, at);
alter table music_link_events enable row level security;
grant select, insert on music_link_events to ft_person;
create policy person_music_link_events on music_link_events for all to ft_person using (exists (select 1 from music_links l where l.id = link_id and l.user_id = ft_person_id())) with check (exists (select 1 from music_links l where l.id = link_id and l.user_id = ft_person_id()));
create table if not exists music_link_plays (
  id bigint generated always as identity primary key,
  link_id bigint not null references music_links(id) on delete cascade,
  track_id bigint,
  ip_hash text not null,
  at bigint not null
);
create index if not exists music_link_plays_at on music_link_plays(at);
create index if not exists music_link_plays_link on music_link_plays(link_id);
alter table music_link_plays enable row level security;`,
  },
  {
    // Board #406 (owner, 7 Dec: "yes, add both menu actions"): a queue track added from a Projects track remembers which
    // one, so it reads "From your projects", isn't added twice, and doesn't take desk room (it counts against Projects
    // room only). A plain id, not a key: deleting the Projects track mustn't change the queue track. Additive.
    id: "0166_tracks_project_track",
    sql: `alter table tracks add column if not exists project_track_id bigint;
create unique index if not exists tracks_project_track on tracks(user_id, project_track_id)
  where project_track_id is not null and deleted_at is null and file_key is not null;`,
  },
  {
    // Scanner holds don't run out after a day (owner, 8 Dec: "Uploads are never refused because the scanner is
    // unavailable"; 30-day backstop). Why an upload is held, so only the other reasons (a spent budget, a file the
    // scanner couldn't check) expire after a day: "scanner", "file", "budget" or "budget_all"; null for rows held before this (treated as "scanner"). Additive:
    // code without it holds and expires as before.
    id: "0167_held_reason",
    sql: `alter table uploads add column if not exists held_reason text;`,
  },
  {
    // The held-uploads batch takes the longest-untried upload first and backs off one the scanner keeps answering
    // without a verdict (src/lib/held-uploads.ts), so no single file sits at the head of the queue. held_last_try: when
    // the batch last tried it (null: never). held_misses: how many times the scanner answered for it without a verdict
    // (null counts as none). Additive and nullable: code without them orders by held_at as before.
    id: "0168_held_last_try",
    sql: `alter table uploads add column if not exists held_last_try bigint;
alter table uploads add column if not exists held_misses integer;`,
  },
  {
    // A choice per kind of notification (board #434 part B; owner "Yes, approve", 8 Dec): in the app, by email, or off.
    // Per person; user_id is set by the database from the session. No row means the kind's default (notification-prefs.ts).
    // Security notices are always emailed (owner, 8 Dec: "Yes, security emails always on"), so they are not a kind here.
    id: "0169_notification_prefs",
    sql: `create table if not exists notification_prefs (
  user_id bigint not null default ft_person_id() references users(id) on delete cascade,
  kind text not null check (kind in ('submissions','deletions','plays','downloads','opens','requests','shared','announcements','collection_alerts')),
  channel text not null check (channel in ('in_app','email','off')),
  updated_at bigint not null,
  primary key (user_id, kind)
);
alter table notification_prefs enable row level security;
grant select (user_id, kind, channel, updated_at) on notification_prefs to ft_person;
grant insert (kind, channel, updated_at) on notification_prefs to ft_person;
grant update (channel, updated_at) on notification_prefs to ft_person;
grant delete on notification_prefs to ft_person;
create policy person_notification_prefs on notification_prefs for all to ft_person using (user_id = ft_person_id()) with check (user_id = ft_person_id());`,
  },  {
    // Replies and team notes (board #505, spec v2; Safety 11 Dec). Team notes on a whole callout (collections), a whole
    // project (library_folders) or a project's own track (library_tracks): exactly one target per note. Written by a
    // person on the desk for the desk, never sent to anyone. author_id is set by the database from the session; a
    // teammate who left (or deleted their account) reads as "Former teammate". A Member can withdraw their own waiting
    // reply: held_replies gains 'withdrawn'. Additive: nothing is dropped or rewritten.
    // Safety, 11 Dec: one policy per command, so a raw DELETE also needs the author or an owner/admin (the current-stay
    // rule stays in deleteNote); a trigger refuses a note whose target is on another desk.
    id: "0170_team_notes",
    sql: `create table if not exists team_notes (
  id bigint generated always as identity primary key,
  account_id bigint not null references users(id) on delete cascade,
  author_id bigint default ft_person_id() references users(id) on delete set null,
  collection_id bigint references collections(id) on delete cascade,
  folder_id bigint references library_folders(id) on delete cascade,
  library_track_id bigint references library_tracks(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  created_at bigint not null,
  check (num_nonnulls(collection_id, folder_id, library_track_id) = 1)
);
create index if not exists team_notes_collection on team_notes(collection_id, created_at) where collection_id is not null;
create index if not exists team_notes_folder on team_notes(folder_id, created_at) where folder_id is not null;
create index if not exists team_notes_library_track on team_notes(library_track_id, created_at) where library_track_id is not null;
create index if not exists fk_team_notes_account_id on team_notes(account_id);
create index if not exists fk_team_notes_author_id on team_notes(author_id);
alter table team_notes enable row level security;
grant select (id, account_id, author_id, collection_id, folder_id, library_track_id, body, created_at) on team_notes to ft_person;
grant insert (account_id, collection_id, folder_id, library_track_id, body, created_at) on team_notes to ft_person;
grant delete on team_notes to ft_person;
create policy person_team_notes_read on team_notes for select to ft_person using (ft_desk(account_id));
create policy person_team_notes_add on team_notes for insert to ft_person with check (ft_desk(account_id) and author_id = ft_person_id());
create policy person_team_notes_delete on team_notes for delete to ft_person using (ft_desk(account_id) and (author_id = ft_person_id() or ft_desk_admin(account_id)));
create or replace function ft_team_note_target() returns trigger language plpgsql security definer set search_path = public as $$ begin if not exists (select 1 from collections c where c.id = new.collection_id and c.user_id = new.account_id union all select 1 from library_folders f where f.id = new.folder_id and f.user_id = new.account_id union all select 1 from library_tracks t where t.id = new.library_track_id and t.user_id = new.account_id) then raise exception 'team note target is not on this desk' using errcode = '23514'; end if; return new; end $$;
revoke all on function ft_team_note_target() from public;
create trigger team_notes_target before insert or update on team_notes for each row execute function ft_team_note_target();
alter table held_replies drop constraint if exists held_replies_status_check;
alter table held_replies add constraint held_replies_status_check check (status in ('waiting', 'sent', 'rejected', 'withdrawn'));`,
  },  {
    // A notification choice for team notes (board #505, spec v2 §5a; push lines "Both ok", owner via the hub, 10 Dec):
    // shown in the bell, or off. Widens the kind check only; nothing is dropped or rewritten.
    id: "0171_notice_kind_team_notes",
    sql: `alter table notification_prefs drop constraint if exists notification_prefs_kind_check;
alter table notification_prefs add constraint notification_prefs_kind_check check (kind in ('submissions','deletions','plays','downloads','opens','requests','shared','announcements','collection_alerts','team_notes'));`,
  },
  {
    // Fields for the app's sign-in renewal (lib/app-auth). Additive: every column may be empty and no row is rewritten.
    // The wait for a table is limited first, so a busy one fails the build with nothing changed instead of holding up
    // requests behind it. The limit lasts to the end of this run's transaction.
    id: "0173_app_renewal",
    sql: `set local lock_timeout = '5s';
alter table app_refresh_spent add column if not exists retry_hash text,
  add column if not exists next_hash text,
  add column if not exists first_swapped_at bigint,
  add column if not exists recoveries integer;
alter table sessions add column if not exists first_used_at bigint;`,
  },
];
