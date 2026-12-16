"""Reason and first frames of the crashed thread of an .ips report: python3 qa/ios/crash-top.py <file>"""
import json
import sys

with open(sys.argv[1], encoding='utf-8') as f:
    f.readline()  # one line of header JSON
    r = json.load(f)
e = r.get('exception', {})
print(f"       {r.get('procName')}: {e.get('type')} {e.get('signal', '')} {e.get('subtype', '')}")
for key in ('termination', 'asi'):
    if r.get(key):
        print(f"       {key}: {json.dumps(r[key])[:400]}")
images = r.get('usedImages', [])
frames = r.get('lastExceptionBacktrace')
if not frames:
    t = next((t for t in r.get('threads', []) if t.get('triggered')), {})
    frames = t.get('frames', [])
for fr in frames[:25]:
    i = fr.get('imageIndex', -1)
    name = images[i].get('name', '?') if 0 <= i < len(images) else '?'
    print(f"         {name}  {fr.get('symbol', hex(fr.get('imageOffset', 0)))}")
