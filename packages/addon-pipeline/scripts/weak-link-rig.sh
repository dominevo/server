#!/usr/bin/env bash
# One shaped line between the two ends of the live protocol, and the numbers of what crossed it.
#
# Two network namespaces made here and deleted here, joined by a veth pair with netem on both ends:
# the hub's end of weak-link.heavy.spec.ts runs in one, the receiving end in the other. Nothing of
# the machine's own network is touched. Needs root (namespaces), Linux, iproute2, ethtool, setpriv.
#
#   weak-link-rig.sh <slot 1-9> <out.jsonl> <label> <one-way ms> <loss %> <rate kbit|0> <variant>...
#
# Variants, one after the other on the same line:
#   base   one connection, the kernel's defaults (cubic)
#   apart  the sound on a connection of its own
#   moved  as a page does it: the sound with the pictures at first, and on a connection of its own
#          only once the page's own rule sees it arrive late for its pictures again and again. It
#          may never move: the row `side: sound` says where it travelled, each move with its time,
#          and what each of the two places brought
#   reno   congestion control reno on the hub's end
#   bbr    congestion control bbr on the hub's end, set in its namespace only; the module has to
#          be loaded on the machine already, and nothing here loads it
#   bbrmoved  bbr, and the sound moved as in `moved`
#   small  a small send buffer and tcp_notsent_lowat on the hub's end
# Environment: DUR (s, 20), REPS (3), STREAMS (low:1400), WATCH (live-low | live-auto), CARRIER
# (socket | channel: one data channel of the real WebRTC stack, as at a plain address), RUN_AS (uid
# the two ends run as, 1000), RUN_HOME (their home, /work/home), and for a line that changes
# AT (s into each run), THEN_LOSS, THEN_RATE, BACK (s after AT the line is as before).
set -euo pipefail
SLOT=$1 OUT=$2 LABEL=$3 DELAY=$4 LOSS=$5 RATE=$6
shift 6
DUR=${DUR:-20} REPS=${REPS:-3} RUN_AS=${RUN_AS:-1000}
H=wlh$SLOT R=wlr$SLOT NET=10.250.$SLOT PORT=18080
PKG=$(cd "$(dirname "$0")/.." && pwd)
SPEC=src/stream-broker/media-diagnostics/__tests__/weak-link.heavy.spec.ts
TMP=$(mktemp -d /tmp/weak-link.XXXXXX)
chmod 777 "$TMP"
touch "$OUT"
chmod 666 "$OUT"
HUB_PID='' EV_PID=''

as_user() {
  setpriv --reuid="$RUN_AS" --regid="$RUN_AS" --clear-groups env HOME="${RUN_HOME:-/work/home}" \
    PATH=/usr/local/bin:/usr/bin:/bin DOMINEVO_HEAVY_SPECS=1 VITEST_MAX_WORKERS=1 \
    WEAK_LINK_OUT="$OUT" WEAK_LINK_PORT=$PORT WEAK_LINK_HOST="$NET.1" \
    WEAK_LINK_STOP="$TMP/stop" "$@"
}

cleanup() {
  trap "" TERM INT
  touch "$TMP/stop"
  [ -n "$EV_PID" ] && kill "$EV_PID" 2>/dev/null || true
  if [ -n "$HUB_PID" ]; then
    for _ in $(seq 1 40); do kill -0 "$HUB_PID" 2>/dev/null || break; sleep 0.25; done
    kill "$HUB_PID" 2>/dev/null || true
  fi
  # Whatever is still inside a namespace of ours was started by this script.
  for ns in "$H" "$R"; do
    for pid in $(ip netns pids "$ns" 2>/dev/null); do kill "$pid" 2>/dev/null || true; done
    ip netns del "$ns" 2>/dev/null || true
  done
  rm -rf "$TMP"
}
trap cleanup EXIT
trap 'exit 143' TERM INT

# @param 1 loss % @param 2 rate kbit, 0 for none
line() {
  local rate=() limit=1000
  if [ "$2" != 0 ]; then
    # What waits at the narrow place: 300 ms of it, as packets.
    limit=$(( $2 * 1000 / 8 * 3 / 10 / 1500 ))
    [ "$limit" -lt 20 ] && limit=20
    rate=(rate "${2}kbit")
  fi
  ip netns exec "$H" tc qdisc replace dev veh root netem delay "${DELAY}ms" loss "$1%" "${rate[@]}" limit "$limit"
  ip netns exec "$R" tc qdisc replace dev ver root netem delay "${DELAY}ms" loss "$1%" limit 1000
}

ip netns add "$H"
ip netns add "$R"
ip -n "$H" link add veh type veth peer name ver netns "$R"
ip -n "$H" addr add "$NET.1/30" dev veh
ip -n "$R" addr add "$NET.2/30" dev ver
ip -n "$H" link set lo up
ip -n "$R" link set lo up
ip -n "$H" link set veh up
ip -n "$R" link set ver up
# One packet on the wire is one packet for netem: a lost one is 1.5 KB, not a whole batch.
ip netns exec "$H" ethtool -K veh tso off gso off gro off >/dev/null
ip netns exec "$R" ethtool -K ver tso off gso off gro off >/dev/null
line "$LOSS" "$RATE"

cd "$PKG"
ip netns exec "$H" env WEAK_LINK_ROLE=hub WEAK_LINK_CELL="$LABEL" WEAK_LINK_STREAMS="${STREAMS:-low:1400}" \
  bash -c "$(declare -f as_user); OUT='$OUT' PORT=$PORT NET=$NET TMP='$TMP' RUN_AS=$RUN_AS as_user npx vitest run $SPEC" \
  </dev/null >"$TMP/hub.log" 2>&1 &
HUB_PID=$!
for _ in $(seq 1 120); do
  ip netns exec "$R" bash -c "exec 3<>/dev/tcp/$NET.1/$PORT" 2>/dev/null && break
  kill -0 "$HUB_PID" 2>/dev/null || { tail -20 "$TMP/hub.log" >&2; exit 1; }
  sleep 0.5
done

for VARIANT in "$@"; do
  cc=cubic wmem='4096 16384 4194304' lowat=4294967295 sound=''
  case $VARIANT in
    base) ;;
    apart) sound=apart ;;
    moved) sound=moved ;;
    reno) cc=reno ;;
    bbr) cc=bbr ;;
    bbrmoved) cc=bbr sound=moved ;;
    small) wmem='4096 16384 65536' lowat=16384 ;;
    *) echo "unknown variant $VARIANT" >&2; exit 2 ;;
  esac
  ip netns exec "$H" sysctl -qw net.ipv4.tcp_congestion_control=$cc "net.ipv4.tcp_wmem=$wmem" \
    net.ipv4.tcp_notsent_lowat=$lowat
  rm -f "$TMP"/mark.*
  line "$LOSS" "$RATE"
  if [ -n "${AT:-}" ]; then
    (
      for rep in $(seq 0 $((REPS - 1))); do
        until [ -e "$TMP/mark.$rep" ]; do sleep 0.1; done
        sleep "$AT"
        line "${THEN_LOSS:-$LOSS}" "${THEN_RATE:-$RATE}"
        sleep "$BACK"
        line "$LOSS" "$RATE"
      done
    ) &
    EV_PID=$!
  fi
  ip netns exec "$R" env WEAK_LINK_ROLE=receiver WEAK_LINK_CELL="$LABEL" WEAK_LINK_VARIANT="$VARIANT" \
    WEAK_LINK_SECONDS="$DUR" WEAK_LINK_REPS="$REPS" WEAK_LINK_SOUND="$sound" \
    WEAK_LINK_WATCH="${WATCH:-live-low}" WEAK_LINK_MARK="$TMP/mark" WEAK_LINK_CARRIER="${CARRIER:-socket}" \
    bash -c "$(declare -f as_user); OUT='$OUT' PORT=$PORT NET=$NET TMP='$TMP' RUN_AS=$RUN_AS as_user npx vitest run $SPEC" \
    </dev/null >"$TMP/receiver.log" 2>&1 &
  # In the background: a signal to this script is heard while it waits, and no input is waited for.
  RECV_PID=$!
  wait "$RECV_PID" || { tail -30 "$TMP/receiver.log" >&2; exit 1; }
  if [ -n "$EV_PID" ]; then
    wait "$EV_PID" 2>/dev/null || true
    EV_PID=''
  fi
done
