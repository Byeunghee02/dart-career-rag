#!/usr/bin/env bash
# OpenDART 인증키를 Secrets Manager 에 저장한다. (키는 화면·셸 기록에 남지 않음)
source "$(dirname "$0")/common.sh"

SECRET_ARN="$(output OpenDartSecretArn)"
read -r -s -p "OpenDART 인증키(40자)를 붙여 넣고 Enter: " KEY
echo
if [[ ${#KEY} -ne 40 ]]; then
  echo "인증키 길이가 40자가 아닙니다 (${#KEY}자). 다시 확인하세요." >&2
  exit 1
fi
aws secretsmanager put-secret-value \
  --secret-id "$SECRET_ARN" \
  --secret-string "{\"OPENDART_API_KEY\":\"$KEY\"}" \
  --query 'VersionId' --output text >/dev/null
unset KEY
echo "저장 완료: $SECRET_ARN"
