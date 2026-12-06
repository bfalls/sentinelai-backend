#!/usr/bin/env bash
set -euo pipefail
export AWS_PAGER=""

action="${1:-}"
filters=('Name=tag:Name,Values=sentinelai')
case "$action" in
  service-start|service-stop|service-restart|service-status|taky-start|taky-stop|taky-status|public-ip|public-dns)
    filters+=('Name=instance-state-name,Values=running')
    ;;
  start|stop|restart|status)
    filters+=('Name=instance-state-name,Values=pending,running,stopping,stopped')
    ;;
  *)
    echo "Unknown EC2 action: $action" >&2
    exit 2
    ;;
esac

describe() {
  aws ec2 describe-instances --filters "${filters[@]}" --query "$1" --output "${2:-text}"
}

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
format_result() {
  printf '%s\n' "$1" | node "$script_dir/format-service-result.cjs" "$2"
}

case "$action" in
  status)
    state="$(describe 'Reservations[0].Instances[0].State.Name' json)"
    format_result "$state" ec2-status
    exit
    ;;
  public-ip) describe 'Reservations[0].Instances[0].PublicIpAddress'; exit ;;
  public-dns) describe 'Reservations[0].Instances[0].PublicDnsName'; exit ;;
esac

instance_id="$(describe 'Reservations[].Instances[].InstanceId')"
if [[ ! "$instance_id" =~ ^i-[0-9a-f]+$ ]]; then
  echo "Expected one matching SentinelAI instance for $action." >&2
  exit 1
fi

case "$action" in
  start|stop|restart)
    operation="$action"
    states="StartingInstances"
    if [[ "$action" == restart ]]; then
      aws ec2 stop-instances --instance-ids "$instance_id" >/dev/null
      aws ec2 wait instance-stopped --instance-ids "$instance_id"
      operation="start"
    elif [[ "$action" == stop ]]; then
      states="StoppingInstances"
    fi
    state="$(aws ec2 "$operation-instances" --instance-ids "$instance_id" \
      --query "$states[0].CurrentState.Name" --output json)"
    format_result "$state" "ec2-$action"
    exit
    ;;
  service-status)
    command="sudo systemctl show sentinelai-backend.service -p LoadState -p ActiveState -p SubState -p UnitFileState -p MainPID"
    command+=" && { printf 'Health='; curl -fs --max-time 3 http://127.0.0.1:8000/healthz || true; }"
    ;;
  service-*) command="sudo systemctl ${action#service-} sentinelai-backend.service" ;;
  taky-status)
    command="sudo docker inspect --type container --format 'State={{.State.Status}} RestartPolicy={{.HostConfig.RestartPolicy.Name}} PID={{.State.Pid}}' taky-cot"
    ;;
  taky-*) command="sudo docker ${action#taky-} taky-cot" ;;
esac

command_id="$(aws ssm send-command --instance-ids "$instance_id" \
  --document-name AWS-RunShellScript --parameters "commands=[\"$command\"]" \
  --query 'Command.CommandId' --output text)"
result_args=(--command-id "$command_id" --instance-id "$instance_id")
aws ssm wait command-executed "${result_args[@]}" 2>/dev/null || true
reply="$(aws ssm get-command-invocation "${result_args[@]}" \
  --query '{Status:Status,Output:StandardOutputContent,Error:StandardErrorContent}' --output json)"
format_result "$reply" "$action"
