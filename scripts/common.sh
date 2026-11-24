#!/usr/bin/env bash
# 공통 설정: 스택 이름·리전과 CloudFormation 출력값 조회 함수
set -euo pipefail

# Git 에 올리지 않는 로컬 설정 (.env.deploy) 이 있으면 읽는다.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$ROOT_DIR/.env.deploy" ]]; then
  set -a; source "$ROOT_DIR/.env.deploy"; set +a
fi

STACK_NAME="${STACK_NAME:-dart-career-rag-dev}"
AWS_REGION="${AWS_REGION:-ap-northeast-2}"
export AWS_REGION AWS_DEFAULT_REGION="$AWS_REGION"

output() {
  aws cloudformation describe-stacks \
    --stack-name "$STACK_NAME" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" \
    --output text
}
