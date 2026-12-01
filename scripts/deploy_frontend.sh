#!/usr/bin/env bash
# React 프런트엔드를 빌드해 S3 에 올리고 CloudFront 캐시를 무효화한다.
source "$(dirname "$0")/common.sh"
WEB="$ROOT_DIR/frontend"

API_URL="$(output ApiUrl)"
BUCKET="$(output FrontendBucketName)"
DIST_ID="$(output DistributionId)"
FRONT_URL="$(output FrontendUrl)"
CLIENT_ID="$(output UserPoolClientId)"

# 1. 빌드 (Node.js 24)
cd "$WEB"
npm ci --no-audit --no-fund
npm test
npm run build

# 2. 런타임 설정: 빌드 결과물에 넣지 않고 config.js 로 따로 둔다 (스택이 바뀌어도 다시 빌드할 필요 없음)
printf "window.APP_CONFIG = { apiUrl: '%s', region: '%s', userPoolClientId: '%s' };\n" \
  "$API_URL" "$AWS_REGION" "$CLIENT_ID" > "$WEB/dist/config.js"
rm -f "$WEB/dist/config.example.js"

# 3. 업로드: 해시가 붙은 assets/ 는 오래 캐시, index.html·config.js 는 매번 새로 받게 한다
aws s3 sync "$WEB/dist/assets" "s3://$BUCKET/assets" --delete \
  --cache-control "public, max-age=31536000, immutable"
aws s3 sync "$WEB/dist" "s3://$BUCKET" --delete --exclude "assets/*" \
  --cache-control "no-cache"
aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/*" \
  --query 'Invalidation.Id' --output text >/dev/null

echo "프런트엔드 배포 완료: $FRONT_URL"
echo "(CloudFront 반영까지 1~2분 걸릴 수 있습니다)"
