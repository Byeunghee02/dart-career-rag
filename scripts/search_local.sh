#!/usr/bin/env bash
# S3 parsed/ 를 .cache/parsed 로 내려받고 로컬 검색을 실행한다.
source "$(dirname "$0")/common.sh"
BUCKET="$(output DocumentBucketName)"
mkdir -p "$ROOT_DIR/.cache/parsed"
aws s3 sync "s3://$BUCKET/parsed/" "$ROOT_DIR/.cache/parsed/" --only-show-errors
if [[ $# -gt 0 ]]; then
  node "$ROOT_DIR/scripts/search_local.mjs" "$ROOT_DIR/.cache/parsed" "$@"
else
  mapfile -t QS < <(grep -v '^\s*#' "$ROOT_DIR/docs/sample-questions.txt" | grep -v '^\s*$')
  node "$ROOT_DIR/scripts/search_local.mjs" "$ROOT_DIR/.cache/parsed" "${QS[@]}"
fi
