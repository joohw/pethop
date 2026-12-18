#!/usr/bin/env bash
# Publish immutable pethop installers and their mandatory SHA-256 sidecars to R2.
set -euo pipefail

: "${R2_ACCOUNT_ID:?R2_ACCOUNT_ID is required}"
: "${R2_ACCESS_KEY_ID:?R2_ACCESS_KEY_ID is required}"
: "${R2_SECRET_ACCESS_KEY:?R2_SECRET_ACCESS_KEY is required}"
: "${R2_BUCKET:?R2_BUCKET is required}"

PUBLIC_BASE="${R2_PUBLIC_BASE_URL:-}"
ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"

r2() {
  AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
  AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
  AWS_DEFAULT_REGION=auto \
    aws --endpoint-url "$ENDPOINT" s3 "$@"
}

normalize_tag() {
  local value="${1#v}"
  [[ -n "$value" ]] || { echo 'version is required' >&2; exit 1; }
  printf 'v%s' "$value"
}

publish_artifact() {
  local tag file name digest_file
  tag="$(normalize_tag "$3")"
  file="$5"
  name="$7"
  [[ -f "$file" ]] || { echo "artifact not found: $file" >&2; exit 1; }
  [[ -n "$name" ]] || { echo 'artifact name is required' >&2; exit 1; }

  digest_file="$(mktemp)"
  shasum -a 256 "$file" | awk '{print $1}' > "$digest_file"
  r2 cp "$file" "s3://${R2_BUCKET}/desktop/${tag}/${name}" --cache-control 'public, max-age=31536000, immutable'
  r2 cp "$digest_file" "s3://${R2_BUCKET}/desktop/${tag}/${name}.sha256" --cache-control 'public, max-age=31536000, immutable'
  rm -f "$digest_file"
  printf 'published %s/desktop/%s/%s\n' "${PUBLIC_BASE:-r2}" "$tag" "$name"
}

publish_latest() {
  local tag marker
  tag="$(normalize_tag "$3")"
  marker="$(mktemp)"
  printf '%s' "$tag" > "$marker"
  r2 cp "$marker" "s3://${R2_BUCKET}/desktop/latest.txt" --cache-control 'no-cache, must-revalidate'
  rm -f "$marker"
  printf 'published %s/desktop/latest.txt -> %s\n' "${PUBLIC_BASE:-r2}" "$tag"
}

case "${1:-}" in
  artifact)
    [[ $# -eq 7 && "$2" == '--tag' && "$4" == '--file' && "$6" == '--name' && -n "$7" ]] || {
      echo 'usage: r2-publish.sh artifact --tag vX.Y.Z --file path --name filename' >&2; exit 1;
    }
    publish_artifact "$@"
    ;;
  latest)
    [[ $# -eq 3 && "$2" == '--tag' ]] || { echo 'usage: r2-publish.sh latest --tag vX.Y.Z' >&2; exit 1; }
    publish_latest "$@"
    ;;
  *) echo 'usage: r2-publish.sh artifact|latest ...' >&2; exit 1 ;;
esac
