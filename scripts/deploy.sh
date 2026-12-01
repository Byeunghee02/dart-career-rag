#!/usr/bin/env bash
# 빌드 후 배포. 알림 이메일은 .env.deploy 의 ALERT_EMAIL 에서 읽는다.
# (--parameter-overrides 를 명령줄에 주면 samconfig.toml 의 값을 대체하므로 전체 값을 여기서 넘긴다)
source "$(dirname "$0")/common.sh"

if [[ -z "${ALERT_EMAIL:-}" ]]; then
  echo ".env.deploy 에 ALERT_EMAIL 이 없습니다. cp .env.deploy.example .env.deploy 후 이메일을 입력하세요." >&2
  exit 1
fi

cd "$ROOT_DIR"
sam build
sam deploy --parameter-overrides \
  Stage=dev \
  BedrockModelId="${BEDROCK_MODEL_ID:-anthropic.claude-sonnet-5}" \
  CreateVectorStore="${CREATE_VECTOR_STORE:-true}" \
  DailyQuestionLimit="${DAILY_QUESTION_LIMIT:-5}" \
  MonthlyBudgetUsd="${MONTHLY_BUDGET_USD:-5}" \
  TrailManagementEvents="${TRAIL_MANAGEMENT_EVENTS:-true}" \
  EnableGeneration="${ENABLE_GENERATION:-false}" \
  AlertEmail="$ALERT_EMAIL"
