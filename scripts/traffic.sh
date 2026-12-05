#!/usr/bin/env bash
# 4주차 운영 점검용 테스트 트래픽: 정상 질문 + 의도적 오류(401·400·404·429·스로틀)를 API Gateway 로 보낸다.
#   bash scripts/traffic.sh            # docs/eval-questions.tsv 전체
#   QUESTIONS=5 bash scripts/traffic.sh  # 앞에서 5문항만
# 결과(응답 본문·시간)는 .cache/traffic/<시각>.jsonl 에 저장 → python3 scripts/traffic_report.py 로 요약.
# 비밀번호는 입력만 받고 저장·출력하지 않는다. 질문 수만큼 하루 한도와 Bedrock 호출(계정 B 비용)을 쓴다.
source "$(dirname "$0")/common.sh"

API_URL="$(output ApiUrl)"
CLIENT_ID="$(output UserPoolClientId)"

read -r -p "테스트 계정 이메일: " EMAIL
read -r -s -p "비밀번호: " PASSWORD; echo
TOKEN="$(aws cognito-idp initiate-auth --client-id "$CLIENT_ID" --auth-flow USER_PASSWORD_AUTH \
  --auth-parameters "USERNAME=$EMAIL,PASSWORD=$PASSWORD" \
  --query 'AuthenticationResult.IdToken' --output text)"
unset PASSWORD
if [[ -z "$TOKEN" || "$TOKEN" == "None" ]]; then
  echo "로그인 실패" >&2
  exit 1
fi

mkdir -p "$ROOT_DIR/.cache/traffic"
OUT="$ROOT_DIR/.cache/traffic/$(date +%Y%m%d-%H%M%S).jsonl"
API_URL="$API_URL" TOKEN="$TOKEN" OUT="$OUT" QUESTIONS="${QUESTIONS:-0}" \
  python3 "$ROOT_DIR/scripts/traffic.py" "$ROOT_DIR/docs/eval-questions.tsv"
echo "결과: $OUT"
echo "요약: python3 scripts/traffic_report.py $OUT"
