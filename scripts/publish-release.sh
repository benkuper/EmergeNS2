#!/usr/bin/env bash
set -euo pipefail

tag=${GITHUB_REF_NAME:?}
if [[ ${GITHUB_REF_TYPE:?} != tag || ! "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(b[1-9][0-9]*)?$ ]]; then
  echo "Run this workflow on a release tag, such as v1.0.0b1. Got $tag." >&2
  exit 1
fi

ref="refs/tags/$tag"
remote_refs=$(git ls-remote --exit-code origin "$ref" "$ref^{}")
tag_commit=$(awk -v ref="$ref" '$2 == ref { tag = $1 } $2 == ref "^{}" { peeled = $1 } END { print (peeled ? peeled : tag) }' <<< "$remote_refs")
if [[ "$tag_commit" != "$(git rev-parse HEAD)" ]]; then
  echo "Tag $tag moved since this run started." >&2
  exit 1
fi

mode=${1:-publish}
url="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/releases/download/$tag"
mac_file=EmergeNS2-macOS-Universal.dmg
mac_pending='| macOS Universal | Pending build and verification | |'
mac_row="| macOS Universal | [Disk image (.dmg)]($url/$mac_file) | [Checksum]($url/$mac_file.sha256) |"
notes=$(mktemp)
trap 'rm -f -- "$notes"' EXIT

if [[ "$mode" == prepare-macos || "$mode" == publish-macos ]]; then
  release=$(gh release view "$tag" --json isDraft,isImmutable,assets,body)
  asset_digest() {
    jq -r --arg file "$1" '.assets[] | select(.name == $file and .state == "uploaded") | .digest // error("Missing digest for " + $file)' <<< "$release"
  }
  upload_asset() {
    local file=$1
    if jq -e --arg file "$file" 'any(.assets[]; .name == $file and .state == "starter")' <<< "$release" > /dev/null; then
      gh release delete-asset "$tag" "$file" --yes
    fi
    gh release upload "$tag" "$file"
  }
  disk_digest=$(asset_digest "$mac_file")
  checksum_digest=$(asset_digest "$mac_file.sha256")
  body=$(jq -r '.body // ""' <<< "$release")
  if [[ -n "$disk_digest" && -n "$checksum_digest" && "$body" == *"$mac_row"* ]]; then
    echo "macOS downloads are already published for $tag."
    if [[ "$mode" == prepare-macos ]]; then echo 'needed=false' >> "$GITHUB_OUTPUT"; fi
    exit 0
  fi
  if ! jq -e '(.isDraft or .isImmutable) | not' <<< "$release" > /dev/null; then
    echo "Expected a published, editable release for $tag." >&2
    exit 1
  fi
  if [[ "$mode" == prepare-macos ]]; then
    echo 'needed=true' >> "$GITHUB_OUTPUT"
    exit 0
  fi

  mac_checksum="$mac_file.sha256"
  sha256sum --strict --check -- "$mac_checksum"
  disk_hash=$(sha256sum -- "$mac_file")
  uploaded_digest=$disk_digest
  disk_digest=${uploaded_digest:-sha256:${disk_hash%% *}}
  if [[ ! "$disk_digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    echo "Invalid SHA-256 digest for $mac_file." >&2
    exit 1
  fi
  # A retry may produce a different DMG. Match the checksum to the uploaded bytes.
  printf '%s  %s\n' "${disk_digest#sha256:}" "$mac_file" > "$mac_checksum"
  local_checksum=$(sha256sum -- "$mac_checksum")
  if [[ -n "$checksum_digest" && "$checksum_digest" != "sha256:${local_checksum%% *}" ]]; then
    echo "The published checksum disagrees with $mac_file." >&2
    exit 1
  fi
  if [[ -z "$uploaded_digest" ]]; then upload_asset "$mac_file"; fi
  if [[ -z "$checksum_digest" ]]; then upload_asset "$mac_checksum"; fi

  if [[ "$body" == *"$mac_pending"* ]]; then
    printf '%s\n' "${body/"$mac_pending"/"$mac_row"}" > "$notes"
  elif [[ "$body" != *"$mac_row"* ]]; then
    printf '%s\n\n## macOS download\n\n| Platform | Download | SHA-256 |\n| --- | --- | --- |\n%s\n' "$body" "$mac_row" > "$notes"
  else
    exit 0
  fi
  gh release edit "$tag" --verify-tag --notes-file "$notes"
  exit 0
fi
if [[ "$mode" != publish ]]; then
  echo "Unknown release mode: $mode" >&2
  exit 1
fi

title="EmergeNS2 ${tag#v}"

assets=()
checksums=()
{
  echo '## Downloads'
  echo
  echo '| Platform | Download | SHA-256 |'
  echo '| --- | --- | --- |'
  echo '| Web | [Open the workbench](https://deniskup.github.io/EmergeNS2/) | |'
  while IFS='|' read -r platform label file; do
    printf '| %s | [%s](%s/%s) | [Checksum](%s/%s.sha256) |\n' \
      "$platform" "$label" "$url" "$file" "$url" "$file"
    assets+=("$file" "$file.sha256")
    checksums+=("$file.sha256")
  done <<'DOWNLOADS'
Windows x64|Installer (.exe)|EmergeNS2-Windows-x64-Setup.exe
Windows x64|Portable (.exe)|EmergeNS2-Windows-x64.exe
Linux x64|AppImage|EmergeNS2-Linux-x64.AppImage
Linux x64|Extractable archive (.tar.gz)|EmergeNS2-Linux-x64.tar.gz
DOWNLOADS
  echo "$mac_pending"
} > "$notes"

sha256sum --strict --check -- "${checksums[@]}"

append_changelog() {
  local changelog
  changelog=$(gh api --method POST "repos/$GITHUB_REPOSITORY/releases/generate-notes" \
    -f "tag_name=$tag" --jq '.body')
  printf '\n\n## Changelog\n\n%s\n' "$changelog" >> "$notes"
}

if draft=$(gh release view "$tag" --json isDraft --jq '.isDraft'); then
  if [[ "$draft" == true ]]; then
    append_changelog
    gh release upload "$tag" --clobber "${assets[@]}"
    gh release edit "$tag" --verify-tag --draft=false --prerelease=false --title "$title" --notes-file "$notes"
  else
    echo "Release $tag is already published"
  fi
else
  append_changelog
  gh release create "$tag" --verify-tag --prerelease=false --title "$title" --notes-file "$notes" "${assets[@]}"
fi
