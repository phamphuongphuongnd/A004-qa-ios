#!/usr/bin/env bash
# Fresh simulator: install, open, wait, screenshot, then every parameterless screen by deep link, background and back.
#   bash qa/ios/smoke.sh build/app/TVBeam.app     env DEVICE (device type name, default iPhone 16)
# FAIL (red) when the app is no longer running, was started again, or left a crash report. A link that did not open its
# screen is a WARN: no UI flows here (Step 6). Pictures: out/screens/*.png, app log: out/app.log.
set -u
APP="$1"
OUT="${QA_OUT:-out}"
mkdir -p "$OUT/screens"
say()  { echo "$1" | tee -a "$OUT/summary.txt"; }
fail() { say "FAIL $1"; echo "::error::$1"; BAD=1; }
BAD=0
say ""; say "== Smoke"

BUNDLE=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist")
NAME=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Info.plist")
SCHEME=$(python3 -c 'import json; print(json.load(open("app.json"))["expo"]["scheme"])')

# Runs a command for at most <seconds>: simctl openurl and boot sometimes hang for ever.
capped() {
  local secs="$1"; shift
  "$@" & local pid=$!
  ( sleep "$secs"; kill -TERM "$pid" 2>/dev/null ) & local killer=$!
  wait "$pid"; local code=$?
  kill "$killer" 2>/dev/null; wait "$killer" 2>/dev/null
  return "$code"
}

RUNTIME=$(xcrun simctl list runtimes -j | python3 -c "
import json,sys
r=[x for x in json.load(sys.stdin)['runtimes'] if x.get('platform')=='iOS' and x['isAvailable']]
r.sort(key=lambda x:[int(n) for n in x['version'].split('.')])
print(r[-1]['identifier'])")
TYPE=$(DEVICE="${DEVICE:-iPhone 16}" xcrun simctl list devicetypes -j | DEVICE="${DEVICE:-iPhone 16}" python3 -c "
import json,sys,os
t=json.load(sys.stdin)['devicetypes']
d=[x for x in t if x['name']==os.environ['DEVICE']] or [x for x in t if x['name'].startswith('iPhone')][-1:]
print(d[0]['identifier'])")
UDID=$(xcrun simctl create tvbeam-smoke "$TYPE" "$RUNTIME") || { fail "could not create a simulator ($TYPE, $RUNTIME)"; exit 1; }
say "   ${TYPE##*.} · ${RUNTIME##*.}"
trap 'xcrun simctl shutdown "$UDID" >/dev/null 2>&1; xcrun simctl delete "$UDID" >/dev/null 2>&1' EXIT

# iOS asks "Open in “TVBeam”?" for links sent by simctl: say yes beforehand, there is nobody to tap.
PREFS="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Library/Preferences"
mkdir -p "$PREFS"
/usr/libexec/PlistBuddy -c "Add :com.apple.CoreSimulator.CoreSimulatorBridge-->$SCHEME string $BUNDLE" "$PREFS/com.apple.launchservices.schemeapproval.plist" >/dev/null

xcrun simctl boot "$UDID"
capped 300 xcrun simctl bootstatus "$UDID" -b >/dev/null || { fail "the simulator did not start in 5 minutes"; exit 1; }
touch "$OUT/.start"
xcrun simctl install "$UDID" "$APP" || { fail "the app could not be installed"; exit 1; }
PID=$(xcrun simctl launch "$UDID" "$BUNDLE" | sed -n 's/.*: \([0-9][0-9]*\)$/\1/p')
[ -n "$PID" ] || { fail "the app could not be opened"; exit 1; }

# A simulator app is an ordinary process of the Mac: gone = crashed or quit; another pid = it came back after a crash.
alive() { kill -0 "$PID" 2>/dev/null; }
READ=/tmp/tvbeam-read-screen
swiftc -O qa/ios/read-screen.swift -o "$READ" >/dev/null 2>&1 || { say "WARN could not compile qa/ios/read-screen.swift: screen texts are not read"; READ=true; }
read_screen() { "$READ" "$1" 2>/dev/null; }
shot() { xcrun simctl io "$UDID" screenshot "$OUT/screens/$1.png" >/dev/null 2>&1; }

for _ in 1 2 3 4 5 6 7 8 9 10; do sleep 2; alive || break; done
shot 00-start
if alive; then
  TEXT=$(read_screen "$OUT/screens/00-start.png" | tr '\n' '|')
  say "ok   opened, still running after 20 s · on screen: ${TEXT:-nothing readable}"
else fail "the app closed within 20 s of opening"; fi

N=0
if alive; then
  while IFS= read -r ROUTE; do
    N=$((N+1)); SHOT="$(printf '%02d' $N)-$(echo "$ROUTE" | tr '/' '-')"
    capped 40 xcrun simctl openurl "$UDID" "$SCHEME://$ROUTE" || say "WARN $ROUTE: openurl failed or hung"
    sleep 4
    shot "$SHOT"
    if ! alive; then fail "the app closed on $SCHEME://$ROUTE"; break; fi
    TEXT=$(read_screen "$OUT/screens/$SHOT.png" | tr '\n' '|')
    case "$TEXT" in
      *"Open in"*) say "WARN $ROUTE: iOS asks before opening the link · $TEXT" ;;
      *"This page isn"*) say "WARN $ROUTE: not found page" ;;
      *) say "ok   $ROUTE · $TEXT" ;;
    esac
  done < <(node qa/ios/routes.mjs)
fi

if alive; then
  xcrun simctl launch "$UDID" com.apple.Preferences >/dev/null; sleep 5
  BACK=$(xcrun simctl launch "$UDID" "$BUNDLE" | sed -n 's/.*: \([0-9][0-9]*\)$/\1/p'); sleep 5
  shot 99-back
  if [ "$BACK" = "$PID" ] && alive; then say "ok   background and back"; else fail "the app did not survive going to the background"; fi
fi

xcrun simctl spawn "$UDID" log show --last 15m --style compact --predicate "process == \"$NAME\"" > "$OUT/app.log" 2>/dev/null
grep -iE 'unhandled js|fatal error|Cannot find native module|RCTFatal|TypeError|Invariant Violation|terminating (app|due)' "$OUT/app.log" | cut -c1-300 | sort -u | head -20 > "$OUT/app-errors.txt"
[ -s "$OUT/app-errors.txt" ] && { say "WARN errors in the app log:"; sed 's/^/       /' "$OUT/app-errors.txt" | tee -a "$OUT/summary.txt"; }

# Crash reports are written a few seconds after the crash.
sleep 10
find "$HOME/Library/Logs/DiagnosticReports" -newer "$OUT/.start" \( -name '*.ips' -o -name '*.crash' \) -print0 2>/dev/null | while IFS= read -r -d '' F; do
  grep -q "$BUNDLE" "$F" && cp "$F" "$OUT/"
done
rm -f "$OUT/.start"
CRASHES=$(ls "$OUT" | grep -cE '\.(ips|crash)$')
if [ "$CRASHES" != "0" ]; then
  fail "$CRASHES crash report(s)"
  for F in "$OUT"/*.ips; do [ -f "$F" ] && python3 qa/ios/crash-top.py "$F" | tee -a "$OUT/summary.txt"; done
else say "ok   no crash report"; fi
exit "$BAD"
