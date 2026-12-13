# Virus scanner on our own server: runbook

**Status: live since 12 Dec 2026** (the owner's cutover, after the gate below passed; the Cloudflare scanner is kept for
rollback). These are the files and the steps that moved the virus scanner from Cloudflare Containers (`scanner/`) to
our own Ubuntu 24.04 server, running all day. A code change here reaches the server only when the owner deploys it.

**Operational evidence, 13 Dec 2026.** Forza at `scan.floortest.app` recorded a clean verdict for the production test upload at 01:53:51 UTC. The authenticated health and EICAR checks passed, and both timers were enabled. See [outage recovery](#recover-from-a-scanner-outage). The setup and cutover gates below apply to future setup or traffic changes.

> **ClamAV for commercial use (owner, 11 Dec 2026):** "We can use ClamAV until we are told not to use it." ClamAV's
> written answer is no longer a gate for the switch (step 13). If ClamAV says no, the owner decides what replaces it.

Every step is the owner's: the server, SSH, DNS, Cloudflare, Vercel and every secret. Secrets go straight into the
server's settings file over SSH; never into a chat, an issue, a commit or this repository. Hostnames and addresses below
are placeholders (`scan.example.com`, `<server>`).

## What it is

- **Scan service** (`server.mjs`, `app.mjs`, `clamd.mjs`): Node, listening on `127.0.0.1:8080` only. Same contract as
  the Cloudflare scanner, so the app (`src/lib/scan.ts`) doesn't change:
  - `GET /status` (open) → `{ "container": "running", "clamd": "ready" }` when clamd answers, otherwise
    `{ "container": "starting", "clamd": "not ready" }` (both 200). It reports readiness only: no version, signature date
    or stack detail. clamd is asked at most every 5 seconds. The app reads "running" as awake; anything else counts as
    "can't tell", and its health check reports the scanner down.
  - `GET /health` (secret) → 200 `{ "clamd": true }` or 503 `{ "clamd": false }`.
  - `POST /wake` (secret) → 202 `{ "waking": true }`. Nothing to wake here; kept so the held-uploads job works as is.
  - `POST /scan` (secret) `{ "key": "audio/…" }` → `{ "clean": true }` or `{ "clean": false, "signature": "…" }`;
    400 `Bad key` for any folder but `audio/`, `stems/`, `track-art/`, `library/` (or a body that isn't JSON); 413 for a
    body over 2000 bytes; 503 `Busy` when `SCAN_CONCURRENCY` scans (default 3) are already running, so the app waits,
    asks again and then holds the upload.
  - Anything else 404; a missing or wrong secret 401.
- **Hold and rescan, never clean; engine down = 503, no tries used.** The app accepts the upload, holds it sealed and
  rescans it later; receivers see nothing until it passes. A failure is never answered "clean", and only a real
  detection is "infected".
  - **Engine down** (clamd or YARA-X unreachable, down, timing out or failing to run): 503
    `{ "error": "Scanner unavailable", "reason": "…" }`. The app waits, asks again, then holds the upload as "scanner
    down" without using up any of its tries, and a scanner hold doesn't run out for 30 days (owner, 8 Dec: uploads are never refused because
    the scanner is unavailable; any upload still sealed 30 days after it started is refused, its file deleted and the
    sender told). A run stops after one wait when the scanner never answers; a 5xx or an answer without a verdict for one
    file only backs that file off (15 minutes doubling, at most 6 hours) and the run goes on, so an outage shorter than that never ends in a refused upload: held uploads wait, sealed, and the batch
    rescans them every 15 minutes until one passes. Those unanswered retries are refunded to the daily scan budget, so an
    outage never spends it. The over-an-hour held alert (`/api/health` 503, admin email) is how
    an outage is noticed. The whole service or
    server being down looks the same to the app (Caddy's own 502 with no JSON, or no answer).
  - **This file can't be checked** (it can't be read from the bucket, or clamd itself answers an error for this file):
    502 `{ "error": "Scan failed", "reason": "…" }`, exactly as the Cloudflare scanner answers. The app counts a try
    only when the reason says the file is missing (`NoSuchKey`, `NotFound`); after 3 the sender is told to export the
    track again. Any other reason (`AccessDenied` from wrong or rotated bucket keys, a clamd or socket error, none) is
    treated as the scanner failing: the upload stays a scanner hold, no try counted, the call refunded.
- **clamd** (Ubuntu's `clamav-daemon`) on its local socket only, group `clamav`, mode 660. Never a TCP port.
- **freshclam** (Ubuntu's `clamav-freshclam` service) updates the signatures and tells clamd to reload. No cron job,
  no curl or wget.
- **YARA-X** (optional, off by default): our own rules in `yara/`, run after ClamAV on an unchanged copy of the
  uploaded bytes. See "Turn on YARA-X" at the end.
- **Caddy**: HTTPS on 443, proxies to the service. No `Server` header, security headers on, 2 KB body cap, 200 s
  upstream timeout (the app gives up at 150 s).
- **Self-checks** (systemd timers): `/health` every 5 minutes, the EICAR test daily, each optionally pinging a
  heartbeat monitor so a failed or missed run alerts.
- **Firewall**: ufw lets in SSH and 443 only.
- **SSH**: keys only, no root login. Check with `sudo sshd -T | grep -E '^(passwordauthentication|kbdinteractiveauthentication|pubkeyauthentication|permitrootlogin) '`:
  expect `no`, `no`, `yes`, `no` (Forza checked by the owner, 11 Dec 2026). If any differs, set it in
  `/etc/ssh/sshd_config.d/`, run `sudo sshd -t`, then `sudo systemctl reload ssh`, keeping the current session open.

Files: `systemd/` (units and drop-ins), `setup/clamav-settings.sh`, `setup/firewall.sh`, `Caddyfile`, `.env.example`,
`yara/audio-tricks.yar`. Tests: `tests/scanner-vps.test.ts` (run with `npm test`).

Server size: clamd holds the signatures in about 1.2 GB of memory and briefly twice that while reloading. Use at least
2 GB of memory; on exactly 2 GB, set `ConcurrentDatabaseReload no` in `/etc/clamav/clamd.conf` (scans pause for the
reload instead of doubling memory).

## Set up (owner)

### 1. A read-only R2 key for the scanner

Cloudflare → R2 → Manage API tokens → Create API token:

- **Permissions: Object Read only.** It can read objects (GetObject, HeadObject, list) and nothing else: no writes, no
  deletes, no bucket or account settings.
- **Specify bucket: only the production audio bucket** (the same bucket as `scanner/README.md` step 1). Not "all
  buckets".
- A new key, not the Cloudflare scanner's, so either can be revoked on its own.

Keep the Access Key ID and Secret Access Key for step 7. Don't paste them into a chat.

### 2. Packages

```sh
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y clamav clamav-daemon clamav-freshclam caddy ufw unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades   # answer Yes: security updates install themselves
```

Caddy comes from Ubuntu's own archive (no extra repository).

### 3. Node.js (pinned, checksum checked)

Ubuntu 24.04's own Node is 18, which is past its end of life and too old for the R2 client. Install the official
Node 24 LTS build, pinned, and check it against the published checksums:

```sh
NODE_VERSION=v24.x.y          # the current v24 LTS from https://nodejs.org/en/download (write the exact version here)
cd /tmp
curl -fsSLO "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-x64.tar.xz"
curl -fsSLO "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
grep " node-$NODE_VERSION-linux-x64.tar.xz\$" SHASUMS256.txt | sha256sum -c -   # must print: OK
sudo tar -xJf "node-$NODE_VERSION-linux-x64.tar.xz" -C /usr/local --strip-components=1 --no-same-owner
node --version
```

(This is a one-time download to install software, not a scheduled job.)

### 4. The service user

```sh
sudo useradd --system --user-group --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin floortest-scanner
```

It owns nothing: the code belongs to root, and the service reaches clamd through the `clamav` group only while it runs.

### 5. Copy the files

From a checkout of this branch on the Mac:

```sh
scp -r scanner-vps <server>:/tmp/scanner-vps
```

On the server:

```sh
sudo install -d -m 0755 -o root -g root /opt/floortest-scanner
cd /tmp/scanner-vps
sudo cp app.mjs clamd.mjs yara.mjs eicar.mjs check.mjs server.mjs package.json package-lock.json /opt/floortest-scanner/
sudo cp -r yara /opt/floortest-scanner/
cd /opt/floortest-scanner && sudo npm ci --omit=dev --ignore-scripts --no-audit --no-fund
sudo chown -R root:root /opt/floortest-scanner && sudo chmod -R go-w /opt/floortest-scanner
```

The lockfile pins every package version, and `--ignore-scripts` runs no install scripts.

### 6. ClamAV settings

```sh
sudo sh /tmp/scanner-vps/setup/clamav-settings.sh
sudo install -D -m 0644 /tmp/scanner-vps/systemd/clamav-daemon.override.conf /etc/systemd/system/clamav-daemon.service.d/override.conf
sudo install -D -m 0644 /tmp/scanner-vps/systemd/clamav-daemon.socket.override.conf /etc/systemd/system/clamav-daemon.socket.d/override.conf
sudo systemctl daemon-reload
sudo systemctl enable --now clamav-freshclam
sudo systemctl restart clamav-daemon.socket clamav-daemon
journalctl -u clamav-freshclam -n 20 --no-pager     # the first download takes a few minutes
```

Check:

```sh
ls -l /run/clamav/clamd.ctl          # srw-rw---- clamav clamav
sudo ss -ltnp | grep -c 3310         # 0: clamd has no TCP port
printf 'zPING\0' | sudo -u clamav nc -U -q 2 /run/clamav/clamd.ctl    # PONG
```

### 7. Settings file (secrets)

```sh
sudo install -d -m 0750 -o root -g floortest-scanner /etc/floortest-scanner
sudo install -m 0640 -o root -g floortest-scanner /tmp/scanner-vps/.env.example /etc/floortest-scanner/scanner.env
sudo sh -c 'sed -i "s/^SCAN_SECRET=.*/SCAN_SECRET=$(openssl rand -hex 32)/" /etc/floortest-scanner/scanner.env'
sudo nano /etc/floortest-scanner/scanner.env
```

In the editor: `SCAN_SECRET` is already filled with a new random value. Set `S3_ENDPOINT` and `S3_BUCKET` for the
production audio bucket and the two key values from step 1. Leave `YARA_ENABLED=0`. Copy `SCAN_SECRET` into the
password manager: Vercel needs it in step 13.

### 8. systemd units

```sh
sudo cp /tmp/scanner-vps/systemd/floortest-scanner.service /tmp/scanner-vps/systemd/floortest-scanner-check@.service \
  /tmp/scanner-vps/systemd/floortest-scanner-check-health.timer /tmp/scanner-vps/systemd/floortest-scanner-check-eicar.timer \
  /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now floortest-scanner
sudo systemctl enable --now floortest-scanner-check-health.timer floortest-scanner-check-eicar.timer
systemctl status floortest-scanner --no-pager
sudo systemd-analyze security floortest-scanner     # expect a low exposure score
```

### 9. Firewall

Use your real SSH port. SSH is allowed before the firewall turns on, so this session stays connected.

```sh
sudo SSH_PORT=22 sh /tmp/scanner-vps/setup/firewall.sh
```

Only SSH and 443 are open. Port 80 stays closed: Caddy gets its certificate through the TLS-ALPN challenge on 443.

### 10. Caddy and DNS

1. DNS (owner): an `A` record (and `AAAA` if the server has IPv6) for the scanner's hostname, pointing at the server.
2. On the server:

```sh
sudo cp /tmp/scanner-vps/Caddyfile /etc/caddy/Caddyfile
sudo sed -i 's/scan\.example\.com/<the real scanner hostname>/' /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
journalctl -u caddy -n 30 --no-pager     # "certificate obtained successfully"
```

The real hostname stays on the server only; never commit it.

### 11. Tests on the server

```sh
sudo systemctl start floortest-scanner-check@eicar.service && journalctl -u floortest-scanner-check@eicar -n 5 --no-pager
#   "eicar check passed": clamd flags EICAR and passes clean bytes
sudo systemctl start floortest-scanner-check@health.service && journalctl -u floortest-scanner-check@health -n 5 --no-pager
#   "health check passed"
```

From the Mac (`S` is the secret, read without echoing it; nothing is saved to the shell history):

```sh
H=https://<the real scanner hostname>
curl -s "$H/status"                                            # {"container":"running","clamd":"ready"}
curl -s -o /dev/null -w '%{http_code}\n' "$H/health"           # 401: no secret, refused
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$H/scan"     # 401
curl -sI "$H/status" | grep -i -E '^(server|x-powered-by):'    # nothing: the stack stays hidden
read -rs S; curl -s -H "Authorization: Bearer $S" "$H/health"  # {"clamd":true}
```

A clean file through the whole path: pick a real track already in the bucket (its key from Admin), then

```sh
curl -s -X POST -H "Authorization: Bearer $S" -H 'Content-Type: application/json' -d '{"key":"audio/<a real track key>"}' "$H/scan"
#   {"clean":true}
```

Optional heartbeat monitors: create two https heartbeat checks (5-minute and daily periods) with an uptime service of
your choice and put their URLs in `HEALTH_PING_URL` and `EICAR_PING_URL`, then `sudo systemctl restart floortest-scanner`.
Only the ping is sent, nothing about uploads. The existing uptime monitor can also watch `GET /status`.

### 12. The cutover gate

All five, in this order. Any "no" stops here.

1. **EICAR detected** on the server (step 11 check) and through the service: the owner puts the EICAR test file in the
   test bucket as `audio/test/eicar.wav` (see "Test link" below), `POST /scan` answers
   `{"clean":false,"signature":"Eicar-Test-Signature"}`, then deletes that test object.
2. **A clean file passes** (step 11) and a clean real track sent on the test link reaches the desk.
3. **Hold and rescan, never clean**: with the test link pointed at the server, stop clamd
   (`sudo systemctl stop clamav-daemon.socket clamav-daemon`), send a track on the test link: it's accepted and held, the
   receiver sees nothing. Start clamd again (`sudo systemctl start clamav-daemon.socket clamav-daemon`): within 15
   minutes the batch scans it and it reaches the desk.
4. **Sam tests on the test link**: sending, receiving, a held upload, nothing unscanned on a desk, on phone and desktop.
5. **The owner's yes.** ClamAV's written answer on commercial use is no longer needed (owner, 11 Dec 2026).

**Test link.** Preview uploads go to the preview bucket, which the production key can't read. For the gate only: create
a second key like step 1 but limited to the preview bucket, put it and the preview bucket in
`/etc/floortest-scanner/scanner.env`, restart the service, and set `SCAN_URL` (`https://<scanner hostname>`) and
`SCAN_SECRET` in Vercel for **Preview only**, then redeploy the test link. After the gate, put the production bucket
and key back, restart, remove `SCAN_URL` and `SCAN_SECRET` from Preview, and revoke the preview key.

### 13. Switch production (owner, only after the gate)

1. In a password manager, keep the current Cloudflare `SCAN_URL` and `SCAN_SECRET` (for rollback).
2. Vercel → floortest → Settings → Environment Variables, **Production**: `SCAN_URL` = `https://<scanner hostname>`,
   `SCAN_SECRET` = the server's secret (paste from the password manager, not the clipboard history of a chat).
3. Redeploy production. Send a test track on floortest.app; it reaches the desk. `journalctl -u floortest-scanner -f`
   on the server shows the scan.
4. `/api/health`'s detailed report shows the scanner as `ok`.

### 14. Shut down the Cloudflare scanner (owner, only after the owner's yes)

After a few days of clean running and the owner's yes: stop the Cloudflare Worker and container, then revoke the
Cloudflare scanner's own R2 key. The `scanner/` code stays in the repository until a separate pull request removes it.

### Rollback

**Falling back to Cloudflare after #1031** (the scan-budget change that removed the site-wide daily cap): use a Vercel
deploy rollback to a build before #1031 (it restores the caps), never a scanner-address switch alone. Cloudflare is
billed while it runs, and without the cap nothing limits how long uploads keep it awake.

Before #1031, or with a build from before it, any time after step 13: in Vercel Production, set `SCAN_URL` and `SCAN_SECRET` back to the Cloudflare values and
redeploy. Uploads held meanwhile are rescanned by the next batch. If the Cloudflare scanner was already shut down
(step 14), start it again first, or remove `SCAN_URL` to turn scanning off (uploads then go through unscanned: the
owner's call only).

## Turn on YARA-X (after the gate)

YARA-X is a second check after ClamAV, using our own rules (`yara/audio-tricks.yar`: programs and scripts uploaded as
media, Windows programs hidden inside audio, script text in audio tags). It reads the original uploaded bytes from an
unchanged temporary copy and never alters the file. Off until these steps pass; the same gate applies (EICAR, a clean
file, hold and rescan, Sam on the test link, the owner's yes), and ClamAV's commercial answer still decides cutover.

1. Install the official release binary, pinned and checked (https://github.com/VirusTotal/yara-x/releases, BSD-3-Clause):

```sh
YARA_X_VERSION=v1.x.y          # the release you tested (write the exact version here)
cd /tmp
# The x86_64 Linux build from that release's assets; copy its exact file name from the release page.
curl -fsSLO "https://github.com/VirusTotal/yara-x/releases/download/$YARA_X_VERSION/<asset for x86_64 linux>"
sha256sum <asset>              # must equal the sha256 shown next to the asset on the release page
                               # (or: gh release view "$YARA_X_VERSION" --repo VirusTotal/yara-x --json assets)
# unpack it (tar -xzf or gunzip, as the asset is packed), then:
sudo install -m 0755 -o root -g root yr /usr/local/bin/yr
yr --version
```

   Write the version and the checksum into this runbook in a pull request, so a reinstall must match.

2. Test the rules by hand, as the service user:

```sh
sudo -u floortest-scanner yr scan /opt/floortest-scanner/yara /path/to/a/clean/real/track.wav   # prints nothing
```

   Try several real tracks (WAV and MP3, with and without tags) and artwork. Any output on a real file is a false match:
   fix the rule before going on.

3. Set `YARA_ENABLED=1` in `/etc/floortest-scanner/scanner.env`, then:

```sh
sudo systemctl restart floortest-scanner
sudo systemctl start floortest-scanner-check@eicar.service && journalctl -u floortest-scanner-check@eicar -n 5 --no-pager
#   "eicar check passed" now also means YARA-X flags its test header and passes clean bytes
```

4. Run the gate again (EICAR, a clean real track, hold and rescan with `YARA_TIMEOUT_MS=1` to force a timeout, Sam
   on the test link), then the owner's yes. A YARA-X error or timeout is "hold and rescan, never clean": 503, no tries used, like ClamAV being down.
   To turn it off at once: `YARA_ENABLED=0` and restart.

## Recover from a scanner outage

Start in FloorTest Ops → Incidents (look for “Virus check unavailable”) and Ops → Jobs → “Held uploads virus check.” Record the waiting count, oldest upload, latest job result and first error. Scanner holds stay sealed while the job retries. Keep scanning enabled and let the job recover existing uploads before asking senders to resend.

### Check the scanner on Forza

```sh
curl -fsS --max-time 10 https://scan.floortest.app/status
sudo systemctl status floortest-scanner.service clamav-daemon.service clamav-freshclam.service caddy.service --no-pager
sudo journalctl -u floortest-scanner.service -u clamav-daemon.service -u clamav-freshclam.service -u caddy.service --since '30 minutes ago' --no-pager
sudo systemctl start floortest-scanner-check@health.service floortest-scanner-check@eicar.service
sudo journalctl -u floortest-scanner-check@health.service -u floortest-scanner-check@eicar.service -n 20 --no-pager
systemctl list-timers --all 'floortest-scanner*' --no-pager
```

Public `/status` verifies HTTPS, the scanner HTTP listener and whether clamd answers (`"clamd": "ready"`, or `"container": "starting", "clamd": "not ready"` when it doesn't; readiness only, no versions), once the #1032 `app.mjs` is deployed on Forza. The authenticated health self-check verifies ClamAV readiness. The EICAR self-check confirms that ClamAV detects the standard harmless test fixture and accepts clean bytes. Expect the health timer every five minutes and EICAR daily.

| Symptom | Action |
| --- | --- |
| Public status fails, local health passes | Check DNS for `scan.floortest.app` and Caddy’s service, TLS and upstream. If its configuration changed, validate it before reloading. |
| Local health fails | Check the scanner and ClamAV logs for a crash, listener failure, socket access or signature database error. Correct the fault, restart the affected unit if needed, and rerun both self-checks. |
| FloorTest gets 401 | Verify the active production deployment is using the intended `SCAN_URL` and that its `SCAN_SECRET` matches Forza’s settings. Keep credentials in their existing stores. A Vercel environment change takes effect on a new deployment. |
| Scan returns 502 with `AccessDenied` | Check the scanner’s bucket-scoped read-only R2 key, endpoint and bucket. A key change on Forza requires restarting the scanner service. |
| Scan returns 502 with `NoSuchKey` or `NotFound` | Check the affected upload’s object using the authorised R2 tools and inspect its held-upload record. Use the job’s file retry path. |
| Scan returns 400 with “Bad key” | Compare the uploader’s key prefix with the scanner’s allowlist. Correct the mismatch and follow the normal release process. |
| Scan returns 503 or times out | Check ClamAV readiness and the scanner log. For “Busy,” check concurrent scans and available CPU and memory before changing limits. Let the held-upload job retry. |
| Scan returns `clean: false` | Follow the file refusal flow. The sender can export a fresh copy and send it again. |

### Confirm delivery after recovery

1. Confirm the public endpoint responds and both self-checks pass.
2. Watch the next scheduled held-upload run and check that the waiting count and oldest age fall. If recovery is urgent, an operator can invoke `GET /api/cron/scan-held` with the existing cron credential, using the [held uploads procedure](../docs/operations.md). Allow for per-file backoff and the batch time limit.
3. Send a clean WAV to a designated test desk. Match the send time to a `clean: true` verdict in the Forza scanner journal, then confirm that the sender receipt says **Delivered** or the track is in the receiving Queue. Record the UTC timestamp and remaining backlog in the incident.
4. If Forza cannot be restored, use the [rollback procedure](#rollback) with the owner: after #1031, that means a Vercel deploy rollback to a build before #1031, never a scanner-address switch alone. Verify the fallback can read production R2 and scan the required upload folders before directing traffic to it.

## Day to day

- Logs: `journalctl -u floortest-scanner` (one line per scan: folder, verdict; never the file name or audio).
- Signatures: `journalctl -u clamav-freshclam`. clamd reloads after each update.
- Checks: `systemctl list-timers 'floortest-scanner-*'`; a failed check shows in `systemctl --failed`.
- Updates: security updates install themselves; reboot when `/var/run/reboot-required` exists. Node: repeat step 3
  with the new v24 patch, then `sudo systemctl restart floortest-scanner`. Code changes: repeat step 5, then restart.
