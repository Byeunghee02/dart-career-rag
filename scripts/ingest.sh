#!/usr/bin/env bash
# 사업보고서 원문 수집·분할: 수집 Lambda 를 action=ingest 로 기업마다 한 번씩 호출한다.
#   bash scripts/ingest.sh                 # MVP 5개사, 2025 사업보고서
#   bash scripts/ingest.sh 005930 000660   # 종목코드 지정
#   YEAR=2024 bash scripts/ingest.sh       # 사업연도 지정
source "$(dirname "$0")/common.sh"

COLLECTOR="$(output CollectorFunctionName)"
YEAR="${YEAR:-2025}"
CODES=("$@")
[[ ${#CODES[@]} -eq 0 ]] && CODES=("${MVP_STOCK_CODES[@]}")

fail=0
for code in "${CODES[@]}"; do
  printf '\n==== %s (%s 사업보고서) ====\n' "$code" "$YEAR"
  out="/tmp/ingest_${code}.json"
  aws lambda invoke --function-name "$COLLECTOR" \
    --cli-binary-format raw-in-base64-out \
    --cli-read-timeout 310 \
    --payload "{\"action\":\"ingest\",\"stock_code\":\"$code\",\"year\":$YEAR}" \
    "$out" > /tmp/ingest_meta.json
  if grep -q FunctionError /tmp/ingest_meta.json; then
    echo "실패:"; pj < "$out"; fail=1
  else
    if ! python3 - "$out" <<'PY'
import json, sys
d = json.load(open(sys.argv[1], encoding="utf-8"))
if d.get("action") != "ingest":
    print("수집 Lambda 가 ingest 결과가 아닌 응답을 돌려줬습니다. 3주차 코드가 배포되지 않았을 수 있습니다 (bash scripts/deploy.sh).")
    print(json.dumps(d, ensure_ascii=False, indent=2))
    sys.exit(1)
print(f"{d['corp_name']} | {d['report_nm']} | 접수 {d['rcept_dt']} | {d['rcept_no']}")
print(f"chunk {d['chunks']}개 (본문 {d['text_chunks']}, 표 {d['table_chunks']}, 주요정보 {d['keyinfo_chunks']}), 섹션 {d['sections']}개")
print(f"원문 {d['raw_key']}  →  chunk 파일 {d['parsed_prefix']}  /  검색 색인 {d['index_key']}")
print(f"최근 365일 공시 {d['recent_disclosures']}건 → 공시 목록 테이블, 교체로 지운 예전 파일 {d['deleted_old_files']}개")
PY
    then fail=1; fi
  fi
done
exit $fail
