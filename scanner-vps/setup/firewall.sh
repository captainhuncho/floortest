#!/bin/sh
# FloorTest VPS scanner firewall: allow SSH and HTTPS (443) in, nothing else. clamd and the scan service listen on
# local addresses only and are never opened. Run as root: SSH_PORT=22 sh firewall.sh
# SSH is allowed BEFORE the firewall is switched on, so the current session is not cut off.
set -eu
SSH_PORT=${SSH_PORT:-22}

ufw default deny incoming
ufw default allow outgoing
ufw limit "$SSH_PORT/tcp" comment "SSH (rate limited)"
ufw allow 443/tcp comment "Caddy HTTPS for the scanner"
ufw --force enable
ufw status verbose
