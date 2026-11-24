#!/usr/bin/env bash
# 프런트엔드를 S3 에 올리고 CloudFront 캐시를 무효화한다.
source "$(dirname "$0")/common.sh"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

API_URL="$(output ApiUrl)"
BUCKET="$(output FrontendBucketName)"
DIST_ID="$(output DistributionId)"
FRONT_URL="$(output FrontendUrl)"
CLIENT_ID="$(output UserPoolClientId)"

printf "window.APP_CONFIG = { apiUrl: '%s', region: '%s', userPoolClientId: '%s' };\n" \
  "$API_URL" "$AWS_REGION" "$CLIENT_ID" > "$ROOT/frontend/config.js"

aws s3 sync "$ROOT/frontend" "s3://$BUCKET" --delete --exclude "config.example.js"
aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/*" \
  --query 'Invalidation.Id' --output text >/dev/null

echo "프런트엔드 배포 완료: $FRONT_URL"
echo "(CloudFront 반영까지 1~2분 걸릴 수 있습니다)"
