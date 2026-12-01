#!/usr/bin/env bash
# Runs a command as if it were another day or hour, to find tests that pass or fail by the calendar.
#
#   scripts/on-another-day.sh 'saturday 10:30' pnpm test
#   scripts/on-another-day.sh 'friday 21:00' pnpm --filter @rswim/domain-comms test
#   scripts/on-another-day.sh 'month-end 12:00' pnpm test:e2e
#   scripts/on-another-day.sh '5 weeks 10:00' pnpm --filter @rswim/seed test
#
# The first argument is a moment as `date -d` reads it, in Asia/Jerusalem unless it names a zone ('23:57 UTC');
# `month-end` stands for the last day of this month. A distance goes before the hour ('5 weeks 10:00'): after the
# hour, `date` takes its number for a time zone. The command, a throwaway Postgres it reaches through
# TEST_DATABASE_ADMIN_URL, and every process they start (the web server, the browser) share one shifted clock, which
# keeps running from that moment.
#
# Linux only. It needs libfaketime (`apt-get install faketime`) and Postgres's own programs (`initdb`, `pg_ctl`).
# Settings: CLOCK_TZ (the zone the moment is read in), CLOCK_PG_PORT (5433), CLOCK_PG_BIN, FAKETIME_LIB, and
# CLOCK_LIMIT, the most minutes the command may take: past it the script prints what every process on the shifted
# clock is waiting on (`scripts/waiting-on.sh`), stops them and fails. Without it the command runs as long as it likes.
# For `pnpm test:e2e` nothing may be listening on port 3100 already: Playwright would reuse that server, and it runs
# on the real clock. The weekly run of all the suites is `.github/workflows/other-days.yml`.
set -euo pipefail

fail() {
  echo "on-another-day: $*" >&2
  exit 2
}

if [ $# -lt 2 ]; then
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
fi
when="$1"
shift

zone="${CLOCK_TZ:-Asia/Jerusalem}"
port="${CLOCK_PG_PORT:-5433}"

# The clock library, in the build made for programs with several threads (Node, the browser).
lib="${FAKETIME_LIB:-}"
if [ -z "$lib" ]; then
  for candidate in /usr/lib/*/faketime/libfaketimeMT.so.1 /usr/lib/faketime/libfaketimeMT.so.1 \
    /usr/lib64/faketime/libfaketimeMT.so.1; do
    if [ -e "$candidate" ]; then
      lib="$candidate"
      break
    fi
  done
fi
[ -n "$lib" ] && [ -e "$lib" ] || fail "libfaketime is missing (Debian, Ubuntu: apt-get install faketime)"

pg_bin="${CLOCK_PG_BIN:-}"
if [ -z "$pg_bin" ]; then
  for candidate in /usr/lib/postgresql/16/bin /usr/lib/postgresql/*/bin; do
    if [ -x "$candidate/initdb" ]; then
      pg_bin="$candidate"
      break
    fi
  done
fi
if [ -z "$pg_bin" ] && command -v initdb >/dev/null 2>&1; then
  pg_bin="$(dirname "$(command -v initdb)")"
fi
[ -n "$pg_bin" ] && [ -x "$pg_bin/initdb" ] || fail "Postgres's own programs (initdb, pg_ctl) are missing"

# The moment, as a number of seconds from now: every process adds the same number to the real clock.
if [[ "$when" == *month-end* ]]; then
  first="$(TZ="$zone" date +%Y-%m-01)"
  when="${when//month-end/$(TZ="$zone" date -d "$first +1 month -1 day" +%F)}"
fi
target="$(TZ="$zone" date -d "$when" +%s)" || fail "cannot read '$when' as a date"
offset=$((target - $(date +%s)))
# Timers and timeouts keep the real pace: only the calendar moves. The last setting belongs with that choice. Left to
# decide for itself, the library rewrites the deadline of every timed wait as if the timers' clock had moved too, and
# the wait ends at once: the browser's threads spin instead of sleeping, and a page takes thirty times longer to load.
# Files keep their real dates (NO_FAKE_STAT). To shift a file's date the library takes a lock shared by every process of
# the command; a process stopped while it held it (Node reads stderr's file details again on its way out, inside the
# signal) waits for itself for ever, and every process that reads a file's details after it waits too.
shift_by="FAKETIME=$(printf '%+d' "$offset")"
shifted=(
  "LD_PRELOAD=$lib${LD_PRELOAD:+:$LD_PRELOAD}"
  "$shift_by"
  "FAKETIME_DONT_FAKE_MONOTONIC=1"
  "FAKETIME_FORCE_MONOTONIC_FIX=0"
  "NO_FAKE_STAT=1"
)

# On this clock Postgres's own timers do not fire while it waits (the library hands it the real clock there): no
# statement_timeout, no lock_timeout, no deadlock detection. A deadlock that the main CI reports after a second hangs
# here until CLOCK_LIMIT.
# Postgres refuses to run as root, so there its programs run as the `postgres` user.
postgres() {
  if [ "$(id -u)" -eq 0 ]; then
    runuser -u postgres -- env "${shifted[@]}" "$@"
  else
    env "${shifted[@]}" "$@"
  fi
}

work="$(mktemp -d "${TMPDIR:-/tmp}/rswim-clock.XXXXXX")"
if [ "$(id -u)" -eq 0 ]; then chown postgres "$work"; fi
chmod 755 "$work"

cleanup() {
  status=$?
  postgres "$pg_bin/pg_ctl" -D "$work/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# The same sort order as the `postgres` image the main CI uses, where the machine has that locale.
locale=()
if locale -a 2>/dev/null | grep -qix 'en_US.utf8'; then locale=(--locale=en_US.UTF-8); fi

postgres "$pg_bin/initdb" -D "$work/data" -U rswim --auth=trust --encoding=UTF8 ${locale[@]+"${locale[@]}"} \
  >"$work/initdb.log" 2>&1 || {
  cat "$work/initdb.log" >&2
  fail "could not create the throwaway database"
}
postgres "$pg_bin/pg_ctl" -D "$work/data" -w -l "$work/postgres.log" start -o "-p $port \
  -c listen_addresses=localhost -c unix_socket_directories=$work -c timezone=UTC -c max_connections=200 \
  -c fsync=off -c synchronous_commit=off -c full_page_writes=off" >/dev/null || {
  cat "$work/postgres.log" >&2
  fail "could not start the throwaway database (is port $port taken?)"
}

# Both sides must really be on the shifted clock, or the run would prove nothing.
expected=$(($(date +%s) + offset))
on_clock() {
  local drift=$(($1 - expected))
  [ "${drift#-}" -le 120 ]
}
on_clock "$(env "${shifted[@]}" date +%s)" || fail "the clock library did not shift the clock of a new process"
on_clock "$("$pg_bin/psql" -h localhost -p "$port" -U rswim -d postgres -Atc \
  'select extract(epoch from now())::bigint')" || fail "the throwaway database is not on the shifted clock"

echo "on-another-day: it is now $(TZ="$zone" date -d "@$expected" '+%A %F %H:%M') in $zone for: $*"
export TEST_DATABASE_ADMIN_URL="postgresql://rswim:rswim@localhost:$port/postgres"
if [ -z "${CLOCK_LIMIT:-}" ]; then
  env "${shifted[@]}" "$@"
  exit
fi

# Every process on the shifted clock, the database's own aside: each carries the shift in its environment.
on_the_clock() {
  local file pid
  for file in $(grep -lszxF -- "$shift_by" /proc/[0-9]*/environ); do
    pid="${file#/proc/}"
    pid="${pid%/environ}"
    [ "$(cat "/proc/$pid/comm" 2>/dev/null)" = postgres ] || echo "$pid"
  done
}
stop_them() {
  # shellcheck disable=SC2046
  kill "$@" $(on_the_clock) 2>/dev/null || true
}
trap 'stop_them; exit 130' INT TERM

# With a limit the command runs beside this script, which looks at it once a second. A command that is still running
# when the limit passes got stuck somewhere: what each of its processes is waiting on is the only trace of where.
env "${shifted[@]}" "$@" &
command=$!
SECONDS=0
while kill -0 "$command" 2>/dev/null; do
  if [ "$SECONDS" -ge $((CLOCK_LIMIT * 60)) ]; then
    echo "on-another-day: still running after $CLOCK_LIMIT minutes (CLOCK_LIMIT). It is stopped, after this:" >&2
    # shellcheck disable=SC2046
    "$(dirname "$0")/waiting-on.sh" $(on_the_clock) >&2 || true
    stop_them
    sleep 3
    stop_them -9
    echo "on-another-day: stopped: the command did not end in $CLOCK_LIMIT minutes (CLOCK_LIMIT)" >&2
    exit 124
  fi
  sleep 1
done
wait "$command"
