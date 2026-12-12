#!/usr/bin/env bash
#
# shortlistos-admin.sh
#
# Runs a shell command on a ShortlistOS instance through AWS Systems Manager,
# so operator access never depends on a stable public IP.
#
# Why SSM instead of SSH:
#   The operator network sits behind carrier-grade NAT that egresses from
#   several different public addresses. Pinning security groups to "the current
#   IP" therefore breaks at random, which is exactly what happened to SSH and
#   the Jenkins UI. Session Manager authenticates with IAM and travels over the
#   instances' outbound 443, so ports 22/8080 stay closed to the internet.
#
# Usage:
#   ./scripts/shortlistos-admin.sh app    "docker ps"
#   ./scripts/shortlistos-admin.sh jenkins "sudo journalctl -u jenkins -n 50"
#   ./scripts/shortlistos-admin.sh app    /path/to/local-script.sh
#
# Requires: aws cli v2, jq, and a "shortlistos" profile in ~/.aws/credentials.
#
set -uo pipefail

PROFILE="${SHORTLISTOS_PROFILE:-shortlistos}"
REGION="${SHORTLISTOS_REGION:-ap-south-1}"

# Instance IDs are stable for the lifetime of the stack.
declare -A INSTANCES=(
  [app]="i-07b8b04c0fb19d80b"
  [jenkins]="i-09bbaaae108b9c54b"
)

HOST="${1:-}"
shift || true

if [[ -z "$HOST" || -z "${INSTANCES[$HOST]:-}" ]]; then
  echo "usage: $0 <app|jenkins> <command or script path>" >&2
  exit 2
fi

# Accept either an inline command or a local file path (uploaded by the agent).
if [[ $# -eq 1 && -f "$1" ]]; then
  COMMAND="$(cat "$1")"
else
  COMMAND="$*"
fi

if [[ -z "$COMMAND" ]]; then
  echo "error: empty command" >&2
  exit 2
fi

INSTANCE="${INSTANCES[$HOST]}"
AWS=(aws --profile "$PROFILE" --region "$REGION")

PARAMS="$(mktemp)"
trap 'rm -f "$PARAMS"' EXIT
jq -n --arg c "$COMMAND" '{commands:[$c]}' >"$PARAMS"

CMD_ID="$("${AWS[@]}" ssm send-command \
  --instance-ids "$INSTANCE" \
  --document-name AWS-RunShellScript \
  --comment "shortlistos-admin: $HOST" \
  --parameters "file://$PARAMS" \
  --query 'Command.CommandId' --output text)"

printf 'running on %s (%s)...\n' "$HOST" "$CMD_ID" >&2

# Poll until the invocation leaves Pending/InProgress, then print both streams.
for _ in $(seq 1 60); do
  status="$("${AWS[@]}" ssm get-command-invocation \
    --command-id "$CMD_ID" --instance-id "$INSTANCE" \
    --query Status --output text 2>/dev/null || echo Pending)"
  case "$status" in
    Pending|InProgress|Delayed) sleep 3 ;;
    *) break ;;
  esac
done

"${AWS[@]}" ssm get-command-invocation \
  --command-id "$CMD_ID" --instance-id "$INSTANCE" \
  --query '[StandardOutputContent,StandardErrorContent]' --output text

[[ "$status" == "Success" ]]
