#!/usr/bin/env bash
# 알림 SNS 주제의 구독 상태 확인: 확인됨(Confirmed)이 0 이면 알람이 아무에게도 가지 않는다.
source "$(dirname "$0")/common.sh"
TOPIC="$(output AlertTopicArn)"
read -r CONFIRMED PENDING < <(aws sns get-topic-attributes --topic-arn "$TOPIC" \
  --query 'Attributes.[SubscriptionsConfirmed,SubscriptionsPending]' --output text)
echo "알림 구독: 확인됨 ${CONFIRMED}건, 확인 대기 ${PENDING}건"
if [[ "$CONFIRMED" == "0" ]]; then
  if [[ "$PENDING" != "0" ]]; then
    echo "→ 받은편지함의 'AWS Notification - Subscription Confirmation' 메일에서 Confirm subscription 을 누르세요 (3일 안)."
  else
    echo "→ 구독이 없습니다. .env.deploy 의 ALERT_EMAIL 을 확인하고 bash scripts/deploy.sh 로 다시 배포하세요."
  fi
  exit 1
fi
