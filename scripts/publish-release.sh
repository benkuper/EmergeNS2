#!/usr/bin/env bash
set -euo pipefail

tag=${GITHUB_REF_NAME:?}
if [[ ! "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(b[1-9][0-9]*)?$ ]]; then
  echo "Invalid release tag: $tag" >&2
  exit 1
fi

title="EmergeNS2 ${tag#v}"
flags=(--prerelease=false)
if [[ "$tag" == *b* ]]; then
  flags+=(--prerelease --latest=false)
fi

notes=$(mktemp)
trap 'rm -f -- "$notes"' EXIT
url="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/releases/download/$tag"
assets=()
checksums=()
{
  echo '## Downloads'
  echo
  echo '| Platform | Download | SHA-256 |'
  echo '| --- | --- | --- |'
  echo '| Web | [Open the workbench](https://benkuper.github.io/EmergeNS2/) | |'
  while IFS='|' read -r platform label file; do
    printf '| %s | [%s](%s/%s) | [Checksum](%s/%s.sha256) |\n' \
      "$platform" "$label" "$url" "$file" "$url" "$file"
    assets+=("$file" "$file.sha256")
    checksums+=("$file.sha256")
  done <<'DOWNLOADS'
Windows x64|Installer (.exe)|EmergeNS2-Windows-x64-Setup.exe
Windows x64|Portable (.exe)|EmergeNS2-Windows-x64.exe
macOS Universal|Disk image (.dmg)|EmergeNS2-macOS-Universal.dmg
Linux x64|AppImage|EmergeNS2-Linux-x64.AppImage
Linux x64|Extractable archive (.tar.gz)|EmergeNS2-Linux-x64.tar.gz
DOWNLOADS
} > "$notes"

sha256sum --strict --check -- "${checksums[@]}"

if draft=$(gh release view "$tag" --json isDraft --jq '.isDraft'); then
  if [[ "$draft" == true ]]; then
    gh release upload "$tag" --clobber "${assets[@]}"
    gh release edit "$tag" --verify-tag --draft=false --title "$title" --notes-file "$notes" "${flags[@]}"
  else
    echo "Release $tag is already published"
  fi
else
  gh release create "$tag" --verify-tag --title "$title" --notes-file "$notes" "${flags[@]}" "${assets[@]}"
fi
