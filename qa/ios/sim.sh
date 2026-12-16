#!/usr/bin/env bash
# The simulator of the smoke launch. Sourced by smoke.sh; `bash qa/ios/sim.sh early` is the first step of the job.
# Why early: the FIRST start of a new simulator migrates its data. Measured on macos-26: about 4 minutes on a quiet runner
# (A003, app from the cache), about 10 right after a long xcodebuild (A003), more than 5 in our run 2. So it is done while
# npm and pods download, then the simulator is shut down (its memory goes to the build) and only started again for the smoke.
# state (build/sim/state): ready = first start done and shut down; failed. No file yet = still at it.
SIM_DIR="${SIM_DIR:-build/sim}"
SIM_FIRST_BOOT="${SIM_FIRST_BOOT:-900}"   # seconds for a first start
SIM_NEXT_BOOT="${SIM_NEXT_BOOT:-420}"     # seconds for a start of the one that was prepared

# Runs a command for at most <seconds> (124 when it was stopped): simctl bootstatus and openurl sometimes hang for ever.
capped() {
  local secs="$1" pid waited=0; shift
  "$@" & pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge "$secs" ]; then
      kill -TERM "$pid" 2>/dev/null; sleep 2; kill -KILL "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
      return 124
    fi
    sleep 1; waited=$((waited + 1))
  done
  wait "$pid"
}

# sim_create <name>: sets UDID and SIM_WHAT. Newest iOS of the runner, device type DEVICE.
sim_create() {
  local runtime type prefs
  runtime=$(xcrun simctl list runtimes -j | python3 -c "
import json,sys
r=[x for x in json.load(sys.stdin)['runtimes'] if x.get('platform')=='iOS' and x['isAvailable']]
r.sort(key=lambda x:[int(n) for n in x['version'].split('.')])
print(r[-1]['identifier'])")
  type=$(xcrun simctl list devicetypes -j | DEVICE="${DEVICE:-iPhone 16}" python3 -c "
import json,sys,os
t=json.load(sys.stdin)['devicetypes']
d=[x for x in t if x['name']==os.environ['DEVICE']] or [x for x in t if x['name'].startswith('iPhone')][-1:]
print(d[0]['identifier'])")
  SIM_WHAT="${type##*.} · ${runtime##*.}"
  UDID=$(xcrun simctl create "$1" "$type" "$runtime") || return 1
  # iOS asks "Open in “TVBeam”?" for links sent by simctl: say yes beforehand, there is nobody to tap.
  prefs="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Library/Preferences"
  mkdir -p "$prefs"
  python3 - "$prefs/com.apple.launchservices.schemeapproval.plist" <<'PY'
import json, plistlib, sys
app = json.load(open('app.json', encoding='utf8'))['expo']
with open(sys.argv[1], 'wb') as f:
    plistlib.dump({'com.apple.CoreSimulator.CoreSimulatorBridge-->' + app['scheme']: app['ios']['bundleIdentifier']}, f)
PY
}

# sim_boot <seconds> <log>: starts $UDID and waits until it is usable.
sim_boot() {
  xcrun simctl boot "$UDID" >> "$2" 2>&1
  capped "$1" xcrun simctl bootstatus "$UDID" -b >> "$2" 2>&1
}

sim_delete() { xcrun simctl shutdown "$UDID" >/dev/null 2>&1; xcrun simctl delete "$UDID" >/dev/null 2>&1; }

# sim_ready: a started simulator in UDID. The prepared one first, then one new one. 1 = neither started.
sim_ready() {
  local t=$SECONDS log="$SIM_DIR/boot.log"
  mkdir -p "$SIM_DIR"
  if [ -f "$SIM_DIR/udid" ]; then
    while [ ! -f "$SIM_DIR/state" ] && [ $((SECONDS - t)) -lt $((SIM_FIRST_BOOT + 30)) ]; do sleep 1; done
    if [ "$(cat "$SIM_DIR/state" 2>/dev/null)" = ready ]; then
      UDID=$(cat "$SIM_DIR/udid"); SIM_WHAT=$(cat "$SIM_DIR/what")
      if sim_boot "$SIM_NEXT_BOOT" "$log"; then SIM_NOTE="prepared early, waited $((SECONDS - t)) s"; return 0; fi
      sim_delete
    fi
  fi
  sim_create "tvbeam-smoke-$RANDOM" || return 1
  if sim_boot "$SIM_FIRST_BOOT" "$log"; then SIM_NOTE="new one, waited $((SECONDS - t)) s in all"; return 0; fi
  return 1
}

if [ "${1:-}" = early ]; then
  set -u
  mkdir -p "$SIM_DIR"
  sim_create tvbeam-early || { touch "$SIM_DIR/udid"; echo failed > "$SIM_DIR/state"; exit 0; }
  echo "$SIM_WHAT" > "$SIM_DIR/what"; echo "$UDID" > "$SIM_DIR/udid"
  if sim_boot "$SIM_FIRST_BOOT" "$SIM_DIR/early-boot.log" && xcrun simctl shutdown "$UDID"; then
    echo "first start: $SECONDS s"; echo ready > "$SIM_DIR/state"
  else
    echo "no first start within $SIM_FIRST_BOOT s"; sim_delete; echo failed > "$SIM_DIR/state"
  fi
fi
