#!/usr/bin/env bash
set -euo pipefail
app="${1:-app}"
output="${2:-dist}"
mkdir -p "$output"
output="$(cd "$output" && pwd)"
version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$app/appinfo.json")"
id=com.nexus.commandcenter
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/data/usr/palm/applications/$id" "$tmp/data/usr/palm/packages/$id"
for f in index.html app.js appinfo.json nexus-avatar-icon-v062.png nexus-avatar-largeicon-v062.png nexus-avatar.webp avatar.bundle.js; do cp "$app/$f" "$tmp/data/usr/palm/applications/$id/$f"; done
cp -r "$app/licenses" "$tmp/data/usr/palm/applications/$id/licenses"
printf '{"id":"%s","version":"%s","app":"%s","apps":["%s"],"services":[]}' "$id" "$version" "$id" "$id" > "$tmp/data/usr/palm/packages/$id/packageinfo.json"
size="$(du -sk "$tmp/data" | cut -f1)"
printf 'Package: %s\nVersion: %s\nArchitecture: all\nMaintainer: NEXUS\nDescription: NEXUS Command Center\nInstalled-Size: %s\nwebOS-Package-Format-Version: 2\n' "$id" "$version" "$size" > "$tmp/control"
printf '2.0\n' > "$tmp/debian-binary"
tar -C "$tmp" -czf "$tmp/control.tar.gz" control
tar -C "$tmp/data" -czf "$tmp/data.tar.gz" usr
(cd "$tmp"; ar -cr "$output/${id}_${version}_all.ipk" debian-binary control.tar.gz data.tar.gz)
