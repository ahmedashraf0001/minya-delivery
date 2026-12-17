#!/usr/bin/env bash
# The real customer and courier apps, each on its own emulator, inside the made-up town of edge/sim/world.ts.
# Everything talks to the LOCAL stack through adb reverse; production and real phones are never touched.
#
#   1. npm run db:start                                        (root)
#   2. cd edge && npx tsx sim/world.ts --live --apps           leave it running
#   3. android/scripts/sim.sh build                            apps that point at the local stack
#   4. android/scripts/sim.sh emulator customer | courier      each blocks: run it as a background task
#   5. android/scripts/sim.sh join customer | courier          wait, install, sign in, open
#
#   sim.sh shot customer|courier <name>     screenshot into .agents/runs/sim/
#   sim.sh texts customer|courier           what is written on that screen, with tap points
#   sim.sh tap customer|courier "<text>"    tap the first element whose text contains it
#   sim.sh adb customer|courier <args...>   anything else on that emulator
#   sim.sh down                             close both
#
# The builds land in the usual folder: run `./gradlew assembleDebug` again before installing on a real phone.
set -euo pipefail
export MSYS_NO_PATHCONV=1

SDK="${ANDROID_SDK_ROOT:-$HOME/AppData/Local/Android/Sdk}"
ADB="$SDK/platform-tools/adb"
AVD="${AVD:-Medium_Phone_API_37.0}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$ROOT/.agents/runs/sim"
mkdir -p "$OUT"

API_PORT="${API_PORT:-8787}"
DB_PORT=55321

who() {
  case "${1:?customer or courier}" in
    customer) PORT=5556; PHONE=201000000011 ;;
    courier)  PORT=5558; PHONE=201000000021 ;;
    *) echo "customer or courier"; exit 2 ;;
  esac
  APP="$1"; SERIAL="emulator-$PORT"; PKG="com.minyadelivery.$APP"
}
on() { "$ADB" -s "$SERIAL" "$@"; }
anon_key() {
  (cd "$ROOT" && SEND_SMS_HOOK_SECRET="$(grep '^SEND_SMS_HOOK_SECRET=' supabase/.env.local | cut -d= -f2- | tr -d '\r')" \
    npx supabase status -o json 2>/dev/null) | tr -d '\r' | sed -n 's/.*"ANON_KEY": *"\([^"]*\)".*/\1/p' | head -1
}

case "${1:-}" in
  build)
    key="$(anon_key)"; [ -n "$key" ] || { echo "the local stack is not running"; exit 1; }
    cd "$ROOT/android"
    JAVA_HOME="${JAVA_HOME:-E:/Android/jdk/jdk-17.0.21.1+2}" ./gradlew.bat :app-customer:assembleDebug :app-courier:assembleDebug --console=plain -q \
      "-PMINYA_API_BASE_URL=http://127.0.0.1:$API_PORT" "-PMINYA_SUPABASE_URL=http://127.0.0.1:$DB_PORT" "-PMINYA_SUPABASE_PUBLISHABLE_KEY=$key"
    for a in customer courier; do cp "app-$a/build/outputs/apk/debug/app-$a-debug.apk" "$OUT/$a-local.apk"; done
    echo "built"
    ;;
  emulator)
    who "${2:-}"
    # Read-only: two phones from one image, and nothing of the run stays in it.
    exec "$SDK/emulator/emulator" -avd "$AVD" -port "$PORT" -read-only -no-snapshot -no-boot-anim -no-audio -memory 2048 >"$OUT/emulator-$APP.log" 2>&1
    ;;
  join)
    who "${2:-}"
    for _ in $(seq 1 60); do [ "$(on shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] && break; sleep 5; done
    on reverse "tcp:$API_PORT" "tcp:$API_PORT" >/dev/null
    on reverse "tcp:$DB_PORT" "tcp:$DB_PORT" >/dev/null
    on install -r -g "$(cygpath -m "$OUT/$APP-local.apk")" >/dev/null
    on emu geo fix 31.34 30.52 >/dev/null || true
    key="$(anon_key)"
    before=$(grep -c local_sms_otp "$OUT/worker.log" || true)
    curl -sf -X POST "http://127.0.0.1:$DB_PORT/auth/v1/otp" -H "apikey: $key" -H 'Content-Type: application/json' -d "{\"phone\":\"+$PHONE\"}" >/dev/null
    code=""
    for _ in $(seq 1 40); do
      if [ "$(grep -c local_sms_otp "$OUT/worker.log" || true)" -gt "$before" ]; then
        code=$(grep -o '"local_sms_otp","otp":"[0-9]*"' "$OUT/worker.log" | tail -1 | grep -o '[0-9]\{6\}'); break
      fi
      sleep 0.5
    done
    [ -n "$code" ] || { echo "no sign-in code in $OUT/worker.log; is world.ts running with --apps?"; exit 1; }
    on logcat -c
    on shell am start -W -n "$PKG/.look.SimSignInActivity" --es phone "+$PHONE" --es code "$code" >/dev/null
    for _ in $(seq 1 20); do
      line=$(on logcat -d -s SimSignIn:* | grep -o 'SimSignIn.*' | tail -1 || true)
      [ -n "$line" ] && { echo "$APP: $line"; exit 0; }
      sleep 1
    done
    echo "$APP: no answer from the sign-in"; exit 1
    ;;
  shot)
    who "${2:-}"; on exec-out screencap -p >"$OUT/${3:?name}.png"; echo "$OUT/$3.png"
    ;;
  texts|tap)
    who "${2:-}"
    on shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
    on exec-out cat /sdcard/ui.xml >"$OUT/ui-$APP.xml"
    point=$(python -I -X utf8 - "$(cygpath -m "$OUT/ui-$APP.xml")" "${3:-}" "$1" <<'PY'
import html, re, sys
for node in re.finditer(r'<node [^>]*>', open(sys.argv[1], encoding="utf-8").read()):
    n = node.group(0)
    words = [html.unescape(re.search(rf' {k}="([^"]*)"', n).group(1)) for k in ("text", "content-desc")]
    x1, y1, x2, y2 = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', n).groups())
    at = f"{(x1 + x2) // 2} {(y1 + y2) // 2}"
    if sys.argv[3] == "texts":
        if any(words) or 'EditText' in n: print(at, "|", " / ".join(w for w in words if w) or "(field)")
    elif any(sys.argv[2] in w for w in words):
        print(at)
        break
PY
)
    if [ "$1" = texts ]; then echo "$point"; exit 0; fi
    [ -n "$point" ] || { echo "not on the screen: $3"; exit 1; }
    on shell input tap $point; echo "tapped $3 at $point"
    ;;
  adb)
    who "${2:-}"; shift 2; on "$@"
    ;;
  down)
    for a in customer courier; do who "$a"; on emu kill >/dev/null 2>&1 || true; done
    ;;
  *) sed -n '2,20p' "$0" ;;
esac
