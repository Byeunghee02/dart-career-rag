#!/usr/bin/env bash
# 테스트용 Cognito 사용자를 만든다 (이메일 인증 없이 바로 사용 가능한 상태로).
source "$(dirname "$0")/common.sh"

POOL_ID="$(output UserPoolId)"
DEFAULT_EMAIL="${ALERT_EMAIL:-}"
read -r -p "테스트 사용자 이메일 [$DEFAULT_EMAIL]: " EMAIL
EMAIL="${EMAIL:-$DEFAULT_EMAIL}"
read -r -s -p "비밀번호 (8자 이상, 영문 소문자·숫자 포함): " PASSWORD
echo

aws cognito-idp admin-create-user --user-pool-id "$POOL_ID" --username "$EMAIL" \
  --user-attributes Name=email,Value="$EMAIL" Name=email_verified,Value=true \
  --message-action SUPPRESS >/dev/null
aws cognito-idp admin-set-user-password --user-pool-id "$POOL_ID" --username "$EMAIL" \
  --password "$PASSWORD" --permanent
unset PASSWORD
echo "생성 완료: $EMAIL (웹 페이지와 smoke_test.sh 에서 이 계정으로 로그인)"
