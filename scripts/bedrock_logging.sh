#!/usr/bin/env bash
# Bedrock 모델 호출 로그를 켜고 끈다 (계정·리전 단위 설정).
#   bash scripts/bedrock_logging.sh on      # 테스트 시작 시
#   bash scripts/bedrock_logging.sh off     # 테스트 끝나면 반드시 끄기
#   bash scripts/bedrock_logging.sh status
# 로그에는 질문·답변 원문이 남는다. 로그 그룹 보관 기간은 7일.
source "$(dirname "$0")/common.sh"

case "${1:-status}" in
  on)
    LOG_GROUP="$(output BedrockInvocationLogGroupName)"
    ROLE_ARN="$(output BedrockLoggingRoleArn)"
    aws bedrock put-model-invocation-logging-configuration --logging-config "{
      \"cloudWatchConfig\": {\"logGroupName\": \"$LOG_GROUP\", \"roleArn\": \"$ROLE_ARN\"},
      \"textDataDeliveryEnabled\": true,
      \"imageDataDeliveryEnabled\": false,
      \"embeddingDataDeliveryEnabled\": false
    }"
    echo "Bedrock 호출 로그 켜짐 → $LOG_GROUP (테스트가 끝나면 'off' 실행)"
    ;;
  off)
    aws bedrock delete-model-invocation-logging-configuration
    echo "Bedrock 호출 로그 꺼짐"
    ;;
  status)
    aws bedrock get-model-invocation-logging-configuration --query 'loggingConfig' --output json
    echo "(null 이면 꺼진 상태)"
    ;;
  *)
    echo "사용법: $0 on|off|status" >&2
    exit 1
    ;;
esac
