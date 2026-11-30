#!/usr/bin/env bash
# Prints what each of the given processes is waiting on, for a run that got stuck and says nothing.
#
#   scripts/waiting-on.sh 2944 3410
#
# For every thread: the kernel function it sleeps in and its system call. For the process: the files it holds open
# and, where gdb is installed, where in the program each thread stands. Nothing is changed or stopped.
#
# Linux only. Reading another process takes root on most machines, so the script runs itself through `sudo` where
# that asks no password (the CI runner) and prints what it is allowed to read elsewhere. `scripts/on-another-day.sh`
# calls it for every process on the shifted clock when a command passes CLOCK_LIMIT.
set -uo pipefail

if [ $# -eq 0 ]; then
  sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
fi
if [ "$(id -u)" -ne 0 ] && sudo -n true 2>/dev/null; then exec sudo -n "$0" "$@"; fi

cat <<LEGEND
The real clock reads $(date +%s) seconds. A thread's line: its number, its name, the kernel function it sleeps in (0
when it runs) and its system call: the call's number, six arguments, two addresses. 202 is a wait for another thread (a
fourth argument other than 0x0 points at a deadline, printed after the line), 232 and 281 a wait for input (the fourth
argument is the patience in milliseconds, 0xffffffff for ever), 0 a read and 1 a write (the first argument is the open
file's number), 61 a wait for a child process.
LEGEND

for pid in "$@"; do
  [ -d "/proc/$pid" ] || continue
  echo
  echo "=== process $pid, child of $(ps -o ppid= -p "$pid" | tr -d ' '), started $(ps -o etimes= -p "$pid" | tr -d ' ')" \
    "seconds ago, processor time $(ps -o time= -p "$pid" | tr -d ' '), in $(readlink "/proc/$pid/cwd")"
  echo "    $(tr '\0' ' ' <"/proc/$pid/cmdline" | cut -c1-400)"
  for task in /proc/"$pid"/task/*; do
    call="$(cat "$task/syscall" 2>/dev/null)" || call='?'
    line="$(printf '  %-8s %-16s %-24s %s' "${task##*/}" "$(cat "$task/comm" 2>/dev/null)" \
      "$(cat "$task/wchan" 2>/dev/null)" "$call")"
    read -r number _ _ _ deadline _ <<<"$call"
    if [ "$number" = 202 ] && [ "${deadline:-0x0}" != 0x0 ]; then
      line+="  deadline: $(dd if="/proc/$pid/mem" bs=16 count=1 iflag=skip_bytes skip="$((deadline))" 2>/dev/null |
        od -An -t d8 | xargs)"
    fi
    echo "$line"
  done
  echo "  open files: $(for fd in /proc/"$pid"/fd/*; do printf '%s=%s ' "${fd##*/}" "$(readlink "$fd")"; done)"
  # The stacks take a second or two a process: two minutes of them are enough for one page.
  if command -v gdb >/dev/null 2>&1 && [ "$SECONDS" -lt 120 ]; then
    timeout 30 gdb -p "$pid" -batch -ex 'thread apply all bt 14' 2>&1 | grep -E '^(Thread|#)'
  fi
done
exit 0
