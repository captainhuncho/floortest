#!/bin/sh
# FloorTest VPS scanner: set the few clamd and freshclam options we need, in place, on Ubuntu 24.04.
# Run as root: sh clamav-settings.sh. Safe to run again. Keeps a dated backup of each file it changes.
set -eu

set_opt() { # file option value: replace the option's line if present (commented or not), else append it
  file=$1; opt=$2; val=$3
  if grep -Eq "^#?[[:space:]]*$opt[[:space:]]" "$file"; then
    sed -i -E "s|^#?[[:space:]]*$opt[[:space:]].*|$opt $val|" "$file"
  else
    printf '%s %s\n' "$opt" "$val" >> "$file"
  fi
}
drop_opt() { sed -i -E "s|^([[:space:]]*$2[[:space:]].*)|# \1|" "$1"; }

stamp=$(date +%Y%m%d-%H%M%S)
cp /etc/clamav/clamd.conf "/etc/clamav/clamd.conf.bak-$stamp"
cp /etc/clamav/freshclam.conf "/etc/clamav/freshclam.conf.bak-$stamp"

# clamd: local socket only (group clamav, not world-readable), never a TCP port; tracks are up to 250 MB, so allow a
# little headroom and scan whole files instead of truncating them.
set_opt /etc/clamav/clamd.conf LocalSocket /run/clamav/clamd.ctl
set_opt /etc/clamav/clamd.conf LocalSocketGroup clamav
set_opt /etc/clamav/clamd.conf LocalSocketMode 660
drop_opt /etc/clamav/clamd.conf TCPSocket
drop_opt /etc/clamav/clamd.conf TCPAddr
set_opt /etc/clamav/clamd.conf StreamMaxLength 300M
set_opt /etc/clamav/clamd.conf MaxFileSize 300M
set_opt /etc/clamav/clamd.conf MaxScanSize 300M

# freshclam (runs as its own service, clamav-freshclam): tell clamd to reload after every signature update.
set_opt /etc/clamav/freshclam.conf NotifyClamd /etc/clamav/clamd.conf
set_opt /etc/clamav/freshclam.conf Checks 24

echo "clamd and freshclam settings written (backups: *.bak-$stamp). Now: systemctl restart clamav-freshclam clamav-daemon"
