#!/usr/bin/env bash
# Publish a new HRL Firmware version: ./release.sh VERSION PATH/TO/hrl-firmware-VERSION.zip
set -euo pipefail
cd "$(dirname "$0")"
ver="${1:?usage: ./release.sh VERSION hrl-firmware-VERSION.zip}"
zip="${2:?usage: ./release.sh VERSION hrl-firmware-VERSION.zip}"
[ -f "$zip" ] || { echo "no such file: $zip"; exit 1; }
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
unzip -q "$zip" -d "$tmp"
bin="$(find "$tmp" -name "hrl-$ver.bin" | head -1)"
[ -n "$bin" ] || { echo "hrl-$ver.bin is not in $zip"; exit 1; }
cp "$bin" "firmware/hrl-$ver.bin"
sha="$(sha256sum "firmware/hrl-$ver.bin" | cut -d' ' -f1)"
readme="$(find "$tmp" -name README.txt | head -1)"
notes="$(awk -v v="New in $ver:" 'index($0,v)==1{f=1} f&&/^New in /&&index($0,v)!=1{exit} f' "$readme" | sed "s/^New in $ver: *//")"
short="$(printf '%s' "$notes" | tr '\n' ' ' | sed 's/  */ /g; s/"/\\"/g' | cut -c1-300)"
cat > firmware/latest.json <<J
{
  "version": "$ver",
  "file": "hrl-$ver.bin",
  "sha256": "$sha",
  "date": "$(date +%F)",
  "notes": "$short"
}
J
python3 - "$ver" "$sha" <<'P'
import json, sys
v, sha = sys.argv[1], sys.argv[2]
idx = json.load(open('firmware/index.json'))
idx['versions'] = [x for x in idx['versions'] if x['version'] != v] + [{'version': v, 'file': 'hrl-%s.bin' % v, 'sha256': sha}]
idx['latest'] = v
json.dump(idx, open('firmware/index.json', 'w'), indent=1)
P
git add -A
git commit -m "HRL Firmware $ver"
git push
printf '%s\n\nFlash it from your browser: https://bubsgarage.github.io/hrl-firmware/\n\nOr unzip the installer and run python3 hrl-install.py with the radio switched on.\n' "$notes" > "$tmp/notes.md"
gh release create "v$ver" "$zip" --title "HRL Firmware $ver" --notes-file "$tmp/notes.md"
echo "Published HRL Firmware $ver. The flasher page picks it up within a minute or two."
