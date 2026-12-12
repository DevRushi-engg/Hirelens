#!/usr/bin/env bash
#
# shortlistos-sg-update.sh
#
# Keeps the ShortlistOS security groups in sync with this machine's current
# public IP, so the Jenkins UI, Jenkins SSH and app-instance SSH keep working
# when the ISP rotates the address.
#
# Design notes:
#   * Authorizes the *new* /32 before revoking old ones, so access is never
#     lost mid-change.
#   * Idempotent: exits quietly when the current IP is already allowed.
#   * flock prevents overlapping runs from cron.
#   * Uses the dedicated "shortlistos" AWS CLI profile (~/.aws/credentials).
#   * Only operator-facing ports are managed. The app's public 80/443 and the
#     Jenkins-only rule on 8000 are never touched.
#
# Manual run:   ~/bin/shortlistos-sg-update.sh
# Log:          ~/.shortlistos-sg.log
#
set -uo pipefail

PROFILE="shortlistos"
LOG="$HOME/.shortlistos-sg.log"
LOCK="/tmp/shortlistos-sg-update.lock"

# "<security-group-id>:<port>" pairs owned by the operator IP.
SCOPES=(
  "sg-0ccffbbf5fe591b35:8080"   # shortlistos-jenkins-sg - Jenkins UI
  "sg-0ccffbbf5fe591b35:22"     # shortlistos-jenkins-sg - Jenkins SSH
  "sg-0f2ce51f72125212e:22"     # shortlistos-app-sg     - app SSH
)

exec 9>"$LOCK"
flock -n 9 || exit 0

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >>"$LOG"; }

CURRENT_IP="${CURRENT_IP_OVERRIDE:-$(curl -fsS --max-time 10 https://checkip.amazonaws.com | tr -d '[:space:]')}"
if ! [[ "$CURRENT_IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
  log "ERROR could not determine public IP (got '${CURRENT_IP}')"
  exit 1
fi
CIDR="$CURRENT_IP/32"
AWS=(aws --profile "$PROFILE" --region ap-south-1)

changed=0
for scope in "${SCOPES[@]}"; do
  sg="${scope%%:*}"
  port="${scope##*:}"

  existing=$("${AWS[@]}" ec2 describe-security-groups --group-ids "$sg" --output json 2>>"$LOG" \
    | jq -r --argjson p "$port" \
        '.SecurityGroups[0].IpPermissions[]? | select(.FromPort == $p and .ToPort == $p) | .IpRanges[].CidrIp')

  if ! grep -qx "$CIDR" <<<"$existing"; then
    if "${AWS[@]}" ec2 authorize-security-group-ingress --group-id "$sg" \
         --protocol tcp --port "$port" --cidr "$CIDR" >>"$LOG" 2>&1; then
      log "$sg port $port: authorized $CIDR"
      changed=1
    else
      log "ERROR $sg port $port: failed to authorize $CIDR"
      continue
    fi
  fi

  for old in $existing; do
    [ "$old" = "$CIDR" ] && continue
    if "${AWS[@]}" ec2 revoke-security-group-ingress --group-id "$sg" \
         --protocol tcp --port "$port" --cidr "$old" >>"$LOG" 2>&1; then
      log "$sg port $port: revoked stale $old"
      changed=1
    else
      log "WARN $sg port $port: could not revoke $old"
    fi
  done
done

[ "$changed" -eq 0 ] && log "no change (ip=$CURRENT_IP)"

# Keep the log bounded at 500 lines.
if [ -f "$LOG" ]; then
  tail -n 500 "$LOG" >"$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

exit 0
