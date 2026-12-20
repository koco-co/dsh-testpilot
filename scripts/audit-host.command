#!/bin/bash
# 启动 TestPilot 审计宿主（dsh qa-audit）并只输出一行带 Token 的访问地址。
# 用法：Finder 双击，或终端执行 ./scripts/audit-host.command [端口]
set -euo pipefail

PORT="${1:-${TP_AUDIT_PORT:-7801}}"
LOG="${TP_AUDIT_LOG:-/tmp/tp-audit/host-${PORT}.log}"

if ! command -v dsh >/dev/null 2>&1; then
  echo "未找到 dsh 命令：请先安装 DeepSeek Harness，并确保 dsh 在 PATH 中。" >&2
  exit 1
fi

mkdir -p "$(dirname "$LOG")"

# 清理其他端口遗留的 qa-audit 宿主，避免多实例并发写入导致列表快照滞后
stale="$(pgrep -f 'dsh qa-audit' 2>/dev/null || true)"
for pid in $stale; do
  [ "$pid" = "$$" ] || [ "$pid" = "$PPID" ] && continue
  kill "$pid" 2>/dev/null || true
done

listener_pids() {
  lsof -nP -iTCP:"${PORT}" -sTCP:LISTEN -t 2>/dev/null || true
}

# 只处理监听该端口的进程：确认是本插件的 qa-audit 后再释放，避免误杀其他程序
pids="$(listener_pids)"
if [ -n "$pids" ]; then
  for pid in $pids; do
    cmd="$(ps -p "$pid" -o command= 2>/dev/null || true)"
    case "$cmd" in
      *qa-audit*) kill "$pid" 2>/dev/null || true ;;
      *)
        echo "端口 ${PORT} 被其他进程占用：${pid} ${cmd}" >&2
        exit 1
        ;;
    esac
  done
  for _ in $(seq 1 50); do
    if [ -z "$(listener_pids)" ]; then break; fi
    sleep 0.1
  done
  pids="$(listener_pids)"
  if [ -n "$pids" ]; then
    for pid in $pids; do kill -9 "$pid" 2>/dev/null || true; done
    sleep 0.3
  fi
fi

: > "$LOG"
nohup dsh qa-audit --port "$PORT" --no-open >"$LOG" 2>&1 &
HOST_PID=$!
disown 2>/dev/null || true

# 等待宿主打印带 Token 的地址；只输出该地址，其余信息一律写日志
for _ in $(seq 1 300); do
  if grep -q 'dsh web:' "$LOG" 2>/dev/null; then
    grep 'dsh web:' "$LOG" | tail -1 | sed 's/^.*dsh web: //'
    exit 0
  fi
  if ! kill -0 "$HOST_PID" 2>/dev/null; then
    echo "启动 qa-audit 失败，日志见 ${LOG}：" >&2
    tail -n 20 "$LOG" >&2 || true
    exit 1
  fi
  sleep 0.1
done

echo "启动 qa-audit 超时（端口 ${PORT}），日志见 ${LOG}" >&2
exit 1
