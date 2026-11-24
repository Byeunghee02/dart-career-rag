# 1주차 기획서 대비 구현 현황 (2주차 기준)

표기: ✅ 기획서대로 구현 · 🟡 기획서와 다름(이유 기록) · ⏳ 이후 주차 예정

## 1. 구성 요소 (기획서 4장 표)

| 구성 요소 | 기획서 | 2주차 구현 | 상태 |
|---|---|---|---|
| 웹 프런트엔드 | S3 + CloudFront(OAC), React 정적 웹 | S3 + CloudFront(OAC), **HTML 실행 확인 페이지** | 🟡 React 채팅 화면은 4주차. 인프라는 동일 |
| 백엔드 API | API Gateway REST(Regional) + Lambda(Node.js), `/chat`·`/feedback` | 동일 + 점검용 `GET /health` 추가 | ✅ (`/health` 는 추가 항목) |
| 문서 저장소 | S3 문서 버킷 (raw/, parsed/) | 생성, 버전 관리, SSE-KMS, 퍼블릭 차단, HTTPS 강제 | ✅ |
| 벡터 검색 저장소 | S3 Vectors | 벡터 버킷 + 인덱스(1024차원, cosine) | ✅ |
| 임베딩 모델 | Titan Text Embeddings V2 | — (Knowledge Bases 와 함께 연결) | ⏳ 3주차 |
| 생성 모델 | Claude Sonnet 5, 서울 in-region | `anthropic.claude-sonnet-5`, `/chat` 연결 테스트 | ✅ |
| 검색·적재 관리 | Bedrock Knowledge Bases, chunking NONE | — | ⏳ 3주차 |
| 수집·스케줄링 | EventBridge Scheduler(매일 07:00) + Lambda(Python) + Secrets Manager. 초기 적재는 수동, 스케줄은 다음 정기보고서 공시 시점(2027년 3월)에 켬 | 동일. 스케줄은 생성하되 비활성 | ✅ |
| 공시 목록 DB | DynamoDB, 키: 고유번호 / 접수일#접수번호 | 동일 키로 생성, 수집 Lambda 가 기록 | ✅ |
| 인증 | Cognito (로그인, API 인가. 과제 기간 관리자 생성 계정, 운영 시 자가 가입) | 사용자 풀(이메일 로그인, 관리자만 생성) + API Gateway Cognito authorizer | ✅ |
| 로그·모니터링 | DynamoDB, CloudWatch, CloudTrail, SNS (WAF 는 운영 단계) | 동일 | ✅ |

## 2. 질문 답변 흐름 (기획서 3장)

| 단계 | 기획서 | 2주차 구현 | 상태 |
|---|---|---|---|
| ① 질문 입력 | Cognito 토큰과 함께 `/chat` 호출 | 동일 (토큰 없으면 401) | ✅ |
| ② ⓐ 일일 질문 수 | Cognito 사용자 ID 키의 DynamoDB 카운터, 원자적 증가 | 동일 (`ADD` + 조건식, 초과 시 429, 1인당 하루 5회) | ✅ |
| ② ⓑⓒ 기업명 추출·의도 분류 | 기업명→고유번호, F4 는 공시 목록 조회 | — | ⏳ 3주차 |
| ③ 검색 | KB Retrieve, top-k 5, 메타데이터 필터 | — | ⏳ 3주차 |
| ④ 생성 | ConverseStream + 응답 스트리밍, `[NO_EVIDENCE]` 처리 | Converse(비스트리밍) 연결 테스트 | 🟡 스트리밍은 4주차 |
| ⑤ 출처 표시 | 인용 번호 ↔ 출처 카드 | 응답에 `sources` 필드만 준비 | ⏳ |
| 공통. 로그 | 질문, 근거 파일 경로, 답변, 응답 시간, 답변 불가 여부, 피드백 / Cognito ID / TTL 90일 | 동일 필드로 기록 (`sources`·`noEvidence` 는 검색 연결 전이라 빈 값) | ✅ |
| F7 피드백 | 👍/👎 저장 | `/feedback` → 해당 로그에 `feedback` 기록 | ✅ |

## 3. 데이터 준비 흐름 (기획서 3장)

| 단계 | 기획서 | 2주차 구현 | 상태 |
|---|---|---|---|
| A 수집 | 인증키 조회 → list.json → document.xml → 주요정보 API | 인증키 조회 → list.json (1개사) | 🟡 원문·주요정보는 3주차 |
| B 저장 | raw/{고유번호}/{사업연도}/{보고서종류}/, parsed/, 공시 목록 → DynamoDB | 공시 목록 → DynamoDB ✅. list.json 응답 원본을 `raw/_list/` 에 보관 | 🟡 `raw/_list/` 는 기획서에 없는 추가 항목(수집 결과 확인·재처리용) |
| C·D chunking·임베딩·적재 | KB NONE, Titan V2, S3 Vectors | 인덱스만 생성(non-filterable 키 4개 지정) | ⏳ 3주차 |
| 운영. 실패 알람 | CloudWatch 알람 → SNS 이메일 | 수집 Lambda Errors 알람 → SNS (실패 시 예외 발생) | ✅ |

## 4. 데이터 접근·로그 (기획서 4장)

| 항목 | 기획서 | 2주차 구현 | 상태 |
|---|---|---|---|
| 수집 Lambda 권한 | 문서 버킷 쓰기·공시 목록 테이블 쓰기·인증키 읽기만 | `s3:PutObject`(raw/*), 테이블 쓰기, 해당 시크릿 읽기만 | ✅ (정정공시 삭제용 권한은 3주차에 추가) |
| 질의응답 Lambda 권한 | KB 검색·모델 호출·DynamoDB 읽기/쓰기만 | 모델 호출(in-region·global 프로파일), 로그·카운터 테이블 Get/Put/Update, 공시 목록 읽기. **S3 권한 없음** | ✅ (KB 검색 권한은 3주차) |
| 저장소 암호화 | 문서 버킷 SSE-KMS, 프런트엔드·벡터 버킷 SSE-S3, 전체 퍼블릭 차단 (기획서 수정본) | 동일 | ✅ |
| 비밀 정보 | Secrets Manager, 코드·환경변수에 넣지 않음 | 환경변수에는 시크릿 ARN 만, 값은 실행 시 조회 | ✅ |
| 비용·남용 방지 | Cognito, 스테이지 스로틀링, 사용자별 카운터 (WAF 는 운영 단계) | 동일 | ✅ |
| CloudWatch Logs | Lambda·API Gateway 액세스 로그, Bedrock 호출 로그(테스트 기간만, 7일 보관) | Lambda·API 액세스 로그(14일), Bedrock 로그 대상·역할 + 켜기/끄기 스크립트 | ✅ |
| CloudTrail | 관리 이벤트 + 문서 버킷 S3 data event (테스트 규모) | 멀티 리전 추적 1개, 문서 버킷 객체 이벤트만 data event, 로그 파일 검증, 로그 버킷 90일 | ✅ |
| 비용 알림 | AWS Budgets 월 $5 (과제 기간) | 실제 80%·예상 100% 초과 시 이메일 | ✅ |
| 지표·대시보드 | p95 지연, 오류율, 답변 불가 비율, 토큰 | — | ⏳ |

## 결정 기록

- 2026-11-22 저장소 암호화: CloudFront OAC 로 SSE-KMS 객체를 읽으려면 고객 관리형 키(키 정책 수정 가능)가 필요하다.
  공개 정적 파일에는 추가 비용을 들이지 않기로 하고, 문서 버킷만 SSE-KMS(AWS 관리형 키)로 두는 쪽으로 기획서 문구를 수정했다.
- 2026-11-22 과제 기간 운영값: 계정은 관리자만 생성, 1인당 하루 질문 5회, 월 예산 알림 $5,
  알림 수신 이메일은 로컬 설정 파일 `.env.deploy` 에 둔다(공개 저장소에 올리지 않음). 기획서 4장에도 반영했다.
- 2026-11-22 AWS WAF 는 운영 단계에 적용 (과제 기간에는 Cognito·스로틀링·일일 한도로 대체).
  CloudTrail data event 는 테스트 규모로 지금 적용. Bedrock 호출 로그는 테스트 기간에만 켜고 7일 보관.
- 2026-11-22 수집 범위: 개발자 선호 기업 중 사업보고서 제출 상장사 20개사(목록은 `docs/target-companies.md`),
  2023~2025 사업연도 사업보고서 + 2026년 반기보고서. 평가셋은 170문항으로 조정.
- 2026-11-22 일정: 초기 적재는 3주차 수동 실행, 정기 수집 스케줄은 2027년 3월 사업보고서 공시 시점에 켬.
  React 채팅 화면은 4주차. 과제 종료 후 `scripts/cleanup.py` + `sam delete` 로 리소스 삭제.
