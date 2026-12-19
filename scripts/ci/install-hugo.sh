#!/usr/bin/env bash
# Install the standard Linux amd64 release into an isolated runner directory.
set -euo pipefail

version=${1:?Usage: install-hugo.sh VERSION BIN_DIR}
bin=${2:?Missing destination directory}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid Hugo version: $version" >&2; exit 1; }
asset="hugo_${version}_linux-amd64.tar.gz"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

fetch=(curl --fail-with-body --silent --show-error --location --proto '=https'
       --retry 3 --connect-timeout 10 --max-time 120)
headers=(-H 'Accept: application/vnd.github+json')
if [[ -n ${GH_TOKEN:-} ]]; then
  headers+=(-H "Authorization: Bearer $GH_TOKEN")
fi
"${fetch[@]}" "${headers[@]}" \
  "https://api.github.com/repos/gohugoio/hugo/releases/tags/v$version" -o "$tmp/release.json" ||
  { echo "Cannot fetch Hugo v$version release metadata" >&2; exit 1; }

jq -e --arg name "$asset" '
  [.assets[] | select(.name == $name)] |
  if length != 1 then error("Expected one asset named " + $name)
  elif (.[0].digest // "" | test("^sha256:[0-9a-f]{64}$") | not)
  then error("Missing or invalid SHA-256 for " + $name)
  else .[0] end
' "$tmp/release.json" > "$tmp/asset.json"
url=$(jq -er '.browser_download_url' "$tmp/asset.json")
digest=$(jq -r '.digest | split(":")[1]' "$tmp/asset.json")
"${fetch[@]}" "$url" -o "$tmp/$asset"
(cd "$tmp" && printf '%s  %s\n' "$digest" "$asset" | sha256sum --check -)
tar -xzf "$tmp/$asset" -C "$tmp" hugo
actual=$("$tmp/hugo" version)
echo "$actual"
[[ $actual == "hugo v$version-"* || $actual == "hugo v$version "* ]] ||
  { echo "Expected Hugo v$version" >&2; exit 1; }
install -Dm755 "$tmp/hugo" "$bin/hugo"
