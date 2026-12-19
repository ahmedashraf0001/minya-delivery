#!/usr/bin/env bash
# Run the customer app on the emulator and look at it, with no server.
# Uses the debug-only LookActivity (app-customer/src/debug), which replays a made-up ride on the real town map.
#
#   scripts/look.sh emulator               run Medium_Phone_API_37.0 on port 5554; blocks, so run it as a background task
#   scripts/look.sh wait                   wait until that emulator has booted (about 30 s)
#   scripts/look.sh install                build the debug app and install it
#   scripts/look.sh shot <scene> [wait_s]  open a scene, wait, save screenshot + UI tree + errors + frame times
#   scripts/look.sh film <scene> [secs]    open a scene and record the screen (mp4)
#   scripts/look.sh size normal|360dp|largest   phone width and font size for the next shots
#   scripts/look.sh tap "<text>"           tap the visible element whose text contains <text> (from a fresh UI dump)
#   scripts/look.sh type <digits>          type into the focused field
#   scripts/look.sh hidekb                 put the keyboard away
#   scripts/look.sh enter                  press the keyboard's enter/done key
#   scripts/look.sh down                   close the emulator
#
# THEME=dark shows the night colours.
# APP=courier drives the courier app instead (scenes: waiting, offer, to_shop, near_shop, at_shop, price_pending,
# approved, purchased, to_customer, arrived, offline, fine; its made-up server moves on as buttons are pressed).
#
# Customer scenes: ride, to_shop, to_customer, lost, arrived, delivered; home, home_live, home_review (home and its
# tabs on made-up data); req1, req2, req2_shop, req3, sent (request steps); cat_food, cat_grocery, cat_parts,
# cat_papers (step 1 per category); review, clarify, finding, price (an order
# before a courier); splash (over home); intro, setup steps, closed, offline, update, account. SPEED=3 plays the ride 3x faster.
# Output: .agents/runs/look/<scene>[_<size>].* (not committed). The demo phone on adb port 5038 is never touched.
set -euo pipefail
export MSYS_NO_PATHCONV=1  # Git Bash must not turn /sdcard paths into Windows paths

SDK="${ANDROID_SDK_ROOT:-$HOME/AppData/Local/Android/Sdk}"
ADB="$SDK/platform-tools/adb"
EMU="$SDK/emulator/emulator"
AVD="${AVD:-Medium_Phone_API_37.0}"
SERIAL="emulator-5554"
APP="${APP:-customer}"   # customer or courier
PKG="com.minyadelivery.$APP"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$ROOT/.agents/runs/look"
SIZE_FILE="$OUT/.size"
mkdir -p "$OUT"
OUTW="$(cygpath -m "$OUT")"  # adb.exe needs a Windows path for local files

adb() { "$ADB" -P 5037 -s "$SERIAL" "$@"; }
size_tag() { [ -f "$SIZE_FILE" ] && cat "$SIZE_FILE" || echo normal; }

case "${1:-}" in
  emulator)
    exec "$EMU" -avd "$AVD" -port 5554 -no-snapshot-save -no-boot-anim -no-audio >"$OUT/emulator.log" 2>&1
    ;;
  wait)
    for _ in $(seq 1 60); do
      [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] && { echo "up: $SERIAL"; exit 0; }
      sleep 5
    done
    echo "emulator did not boot; see $OUT/emulator.log"; exit 1
    ;;
  install)
    (cd "$ROOT/android" && JAVA_HOME="${JAVA_HOME:-E:/Android/jdk/jdk-17.0.21.1+2}" ./gradlew.bat :app-$APP:assembleDebug --console=plain -q)
    adb install -r "$(cygpath -m "$ROOT")/android/app-$APP/build/outputs/apk/debug/app-$APP-debug.apk" >/dev/null
    echo "installed"
    ;;
  size)
    adb shell wm density reset; adb shell settings put system font_scale 1.0
    case "${2:-normal}" in
      360dp)
        w=$(adb shell wm size | tr -d '\r' | sed 's/.*: //' | cut -dx -f1)
        adb shell wm density $(( w * 160 / 360 )) ;;
      largest) adb shell settings put system font_scale 2.0 ;;
      normal) ;;
      *) echo "size: normal|360dp|largest"; exit 2 ;;
    esac
    echo "${2:-normal}" >"$SIZE_FILE"; echo "size ${2:-normal}"
    ;;
  shot|film)
    scene="${2:?scene}"; tag="$scene"; [ "$APP" != customer ] && tag="${APP}_$scene"; [ "${THEME:-light}" = dark ] && tag="${tag}_dark"; [ "$(size_tag)" != normal ] && tag="${tag}_$(size_tag)"
    adb shell am force-stop "$PKG"
    adb logcat -c
    adb shell dumpsys gfxinfo "$PKG" reset >/dev/null 2>&1 || true
    adb shell am start -W -n "$PKG/.look.LookActivity" --es scene "$scene" --es theme "${THEME:-light}" --ei speed "${SPEED:-3}" >/dev/null
    if [ "$1" = film ]; then
      secs="${3:-20}"
      adb shell screenrecord --time-limit "$secs" "/sdcard/look.mp4"
      adb pull /sdcard/look.mp4 "$OUTW/$tag.mp4" >/dev/null; adb shell rm /sdcard/look.mp4
      echo "$OUT/$tag.mp4"
    else
      sleep "${3:-6}"
      adb exec-out screencap -p >"$OUT/$tag.png"
      adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml "$OUTW/$tag.ui.xml" >/dev/null
      # Visible texts, one per line: quick check of what the screen says.
      grep -o 'text="[^"]\+"' "$OUT/$tag.ui.xml" | sed 's/^text="//; s/"$//' >"$OUT/$tag.texts.txt" || true
      echo "$OUT/$tag.png"
    fi
    adb shell dumpsys gfxinfo "$PKG" | grep -E "Total frames|Janky frames|50th|90th|95th|99th" >"$OUT/$tag.frames.txt" || true
    pid=$(adb shell pidof "$PKG" | tr -d '\r' || true)
    adb logcat -d -v brief "*:E" | grep -E "AndroidRuntime|${pid:-NOPID}" | grep -v "E/MESA" >"$OUT/$tag.errors.txt" || true
    [ -z "$pid" ] && echo "APP NOT RUNNING (crashed?)" | tee -a "$OUT/$tag.errors.txt"
    echo "--- frames"; cat "$OUT/$tag.frames.txt"
    echo "--- errors: $(wc -l <"$OUT/$tag.errors.txt") lines"; head -20 "$OUT/$tag.errors.txt"
    ;;
  tap)
    want="${2:?text}"
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
    adb pull /sdcard/ui.xml "$OUTW/tap.ui.xml" >/dev/null
    bounds=$(python -I - "$OUTW/tap.ui.xml" "$want" <<'PY'
import re, sys
xml = open(sys.argv[1], encoding="utf-8").read()
for node in re.finditer(r'<node [^>]*>', xml):
    n = node.group(0)
    text = re.search(r' text="([^"]*)"', n).group(1)
    desc = re.search(r' content-desc="([^"]*)"', n).group(1)
    if sys.argv[2] in text or sys.argv[2] in desc:
        x1, y1, x2, y2 = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', n).groups())
        print((x1 + x2) // 2, (y1 + y2) // 2)
        break
PY
)
    [ -z "$bounds" ] && { echo "no element with text: $want"; exit 1; }
    adb shell input tap $bounds; echo "tapped $want at $bounds"
    ;;
  type)
    adb shell input text "${2:?digits}"
    ;;
  enter)
    adb shell input keyevent 66
    ;;
  hidekb)
    adb shell input keyevent 4
    ;;
  down)
    adb shell wm density reset >/dev/null 2>&1 || true
    adb emu kill >/dev/null 2>&1 || true; rm -f "$SIZE_FILE"; echo "down"
    ;;
  *) sed -n '2,15p' "$0"; exit 2 ;;
esac
