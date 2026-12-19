#!/bin/sh
SELF=$(readlink "$0" 2>/dev/null || echo "$0")
HERE=$(dirname "$SELF")
LIST='{"configured":true,"directories":[]}'
LIST_EXIT=0
ADD_EXIT=0
ADD_ERROR=""
RM_EXIT=0
RM_ERROR=""
[ -f "$HERE/board.conf" ] && . "$HERE/board.conf"

line=""
for arg in "$@"; do line="$line[$arg]"; done
echo "$line" >> "$HERE/argv.log"

[ "$1" = dirs ] || exit 64
verb="$2"
case "$verb" in
  list)
    printf '%s\n' "$LIST"
    exit "$LIST_EXIT"
    ;;
  add)
    [ -n "$ADD_ERROR" ] && echo "$ADD_ERROR" >&2
    exit "$ADD_EXIT"
    ;;
  rm)
    [ -n "$RM_ERROR" ] && echo "$RM_ERROR" >&2
    exit "$RM_EXIT"
    ;;
esac
exit 64
