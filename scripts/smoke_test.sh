#!/usr/bin/env bash
# 배포 후 기본 실행 확인: /health, 인증, /chat(공시 검색), /feedback, 수집 Lambda, DynamoDB 기록
# /chat 을 1회 호출하므로 하루 질문 한도 1회를 쓴다.
source "$(dirname "$0")/common.sh"

API_URL="$(output ApiUrl)"
CLIENT_ID="$(output UserPoolClientId)"
COLLECTOR="$(output CollectorFunctionName)"
DISCLOSURE_TABLE="$(output DisclosureTableName)"
CORP_CODE="${CORP_CODE:-00126380}"

line() { printf '\n==== %s ====\n' "$1"; }

line "1. GET /health (인증 없음)"
curl -s "$API_URL/health" | pj

line "2. POST /chat 토큰 없이 → 401 이어야 정상"
curl -s -o /dev/null -w "HTTP %{http_code}\n" -X POST "$API_URL/chat" \
  -H 'Content-Type: application/json' -d '{"question":"테스트"}'

line "3. Cognito 로그인 (scripts/create_test_user.sh 로 만든 계정)"
read -r -p "이메일 [${ALERT_EMAIL:-}]: " EMAIL
EMAIL="${EMAIL:-${ALERT_EMAIL:-}}"
read -r -s -p "비밀번호: " PASSWORD; echo
ID_TOKEN="$(aws cognito-idp initiate-auth --client-id "$CLIENT_ID" --auth-flow USER_PASSWORD_AUTH \
  --auth-parameters "USERNAME=$EMAIL,PASSWORD=$PASSWORD" \
  --query 'AuthenticationResult.IdToken' --output text)"
unset PASSWORD
echo "ID 토큰 발급 완료 (${#ID_TOKEN}자)"

line "4. POST /chat (인증 포함)"
CHAT_JSON="$(curl -s -X POST "$API_URL/chat" \
  -H 'Content-Type: application/json' -H "Authorization: $ID_TOKEN" \
  -d '{"question":"삼성전자 직원 수와 평균 근속연수는?"}')"
echo "$CHAT_JSON" | python3 "$ROOT_DIR/scripts/show_chat.py"
LOG_ID="$(echo "$CHAT_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("logId",""))')"

line "5. POST /feedback"
if [[ -n "$LOG_ID" ]]; then
  curl -s -X POST "$API_URL/feedback" \
    -H 'Content-Type: application/json' -H "Authorization: $ID_TOKEN" \
    -d "{\"logId\":\"$LOG_ID\",\"rating\":\"up\"}" | pj
else
  echo "/chat 이 실패해 건너뜀"
fi

line "6. 수집 Lambda 수동 실행 (corp_code=$CORP_CODE, 최근 30일)"
aws lambda invoke --function-name "$COLLECTOR" \
  --cli-binary-format raw-in-base64-out \
  --payload "{\"corp_code\":\"$CORP_CODE\",\"days\":30}" \
  /tmp/collector_out.json >/dev/null
pj < /tmp/collector_out.json

line "7. DynamoDB 공시 목록 확인 (최근 5건)"
aws dynamodb query --table-name "$DISCLOSURE_TABLE" \
  --key-condition-expression "corp_code = :c" \
  --expression-attribute-values "{\":c\":{\"S\":\"$CORP_CODE\"}}" \
  --no-scan-index-forward --max-items 5 \
  --query 'Items[].{date:rcept_dt.S,report:report_nm.S}' --output table
