# 공시로 읽는 기업분석 (dart-career-rag)

DART 공시를 근거로 취업 준비생의 기업 분석 질문에 답하는 RAG 챗봇입니다.
지금은 **3주차: RAG 챗봇 MVP** 단계입니다. 5개사(네이버·카카오·삼성전자·SK하이닉스·크래프톤)의
2025 사업보고서를 수집해 섹션·표 단위로 나누고, 질문하면 관련 부분을 찾아 **출처 카드(섹션 경로·발췌·DART 원문 링크)** 로 보여 줍니다.

> **Bedrock 계정 제한 중**: 이 AWS 계정은 Bedrock 모델 호출이 막혀 있습니다(`Error 002: Access to Bedrock models is not allowed for this account`).
> 그래서 Knowledge Bases(Titan 임베딩) 대신 질의응답 Lambda 안의 **BM25 키워드 검색**을 쓰고, Claude 답변 생성은 `EnableGeneration=false` 로 꺼 두었습니다.
> 제한이 풀리면 `ENABLE_GENERATION=true bash scripts/deploy.sh` 로 생성을 켭니다. 자세한 내용은 [`docs/plan-alignment.md`](docs/plan-alignment.md).
> 다른 계정의 Bedrock 을 빌려 쓰려면 [`docs/cross-account-bedrock.md`](docs/cross-account-bedrock.md) (교차 계정 IAM 역할).

## 3주차 MVP 흐름

```
질문 ─▶ /chat (Cognito 인증, 일일 한도)
        ├─ 기업명 추출 (별칭 사전, 긴 이름 우선)
        ├─ "최근 N개월 공시" 질문 → 공시 목록 테이블(DynamoDB)을 접수일 범위로 조회 (F4)
        └─ 그 외 → BM25 검색 (기업 필터, top-k 5 / 비교 질문은 기업별 4개)
                   └─ 근거 부족 판정 → (생성 켜짐) Claude 답변 / (꺼짐) 발췌 + 출처 카드
수집: 수집 Lambda action=ingest → corpCode.xml → list.json(사업보고서 최종본) → document.xml + 주요정보 API
      → 섹션·표 단위 chunk → S3 parsed/{고유번호}/{연도}/A001/0012-table.txt (+ .metadata.json, KB 형식)
      → 검색용 묶음 index/{고유번호}/{연도}-A001.jsonl  (+ 최근 365일 공시 목록 → DynamoDB)
```

## 배포되는 구성

| 구분 | AWS 서비스 | 이번 주 상태 |
|---|---|---|
| 웹 프런트엔드 | S3 + CloudFront (OAC) | 실행 확인 페이지 배포 |
| 백엔드 API | API Gateway (REST, Regional) + Lambda (Node.js 24) | `GET /health`, `POST /chat`·`POST /feedback`(Cognito 인증), 스로틀링, 액세스 로그 |
| 인증 | Amazon Cognito (이메일 로그인, JWT) | 사용자 풀(과제 기간에는 관리자만 계정 생성)·앱 클라이언트·API 인가 |
| 문서 저장소 | S3 (버전 관리, SSE-KMS, 퍼블릭 차단, HTTPS 강제) | 생성 |
| 벡터 검색 저장소 | S3 Vectors 버킷 + 인덱스 (1024차원, cosine) | 생성 (Knowledge Bases 연결은 3주차) |
| 로그·카운터·공시 목록 | DynamoDB 3개 테이블 (온디맨드) | 대화 로그·피드백 기록, 사용자별 일일 질문 수 제한 |
| 인증키 보관 | Secrets Manager | 생성 (값은 배포 후 입력) |
| 수집 | Lambda (Python 3.14) + EventBridge Scheduler | 수동 실행 확인, 스케줄은 비활성 |
| 생성 모델 | Amazon Bedrock Claude Sonnet 5 | `/chat` 연결 테스트 |
| 모니터링·비용 | CloudWatch Logs(Lambda·API 액세스 로그), 수집 실패 알람 → SNS 이메일, AWS Budgets 월 $5 알림 | 적용 |
| 감사 로그 | CloudTrail 추적 1개: 관리 이벤트 + 문서 버킷 S3 data event (로그 버킷 90일 보관) | 적용 (테스트 규모) |
| 모델 호출 로그 | Bedrock model invocation logging → CloudWatch Logs (7일 보관) | 테스트할 때만 `scripts/bedrock_logging.sh on/off` |
| 권한 | 함수별 IAM 역할 (기획서의 접근 범위대로 최소 권한) | 적용 |

기획서와 항목별로 대조한 결과는 [`docs/plan-alignment.md`](docs/plan-alignment.md) 에 있습니다.
Knowledge Bases·응답 스트리밍·WAF·CloudTrail data event 등 이후 주차 항목도 그 문서에 정리했습니다.

## 디렉터리 구조

```
template.yaml          SAM 템플릿 (전체 인프라)
samconfig.toml         배포 설정 (스택 이름, 리전 ap-northeast-2)
src/qa/                질의응답 Lambda (Node.js) — index.mjs(핸들러), search.mjs(BM25·의도), lib.mjs, companies.mjs
src/collector/         수집 Lambda (Python) — app.py(list/ingest), dart_parser.py(원문 XML → chunk)
frontend/              React(Vite) 웹 화면 — src/App.jsx, src/components/, src/lib/(api, 텍스트 처리)
docs/sample-questions.txt  대표 질문 (로컬 검색 점검용)
scripts/               키 입력·프런트 배포·점검·정리 스크립트
tests/                 단위 테스트 (Python unittest, node:test)
.github/workflows/     GitHub Actions (템플릿 lint + 단위 테스트)
```

## 사전 준비

1. 도구 설치 후 버전 확인
   ```bash
   aws --version        # AWS CLI v2.32.0 이상 (aws login 사용)
   sam --version        # AWS SAM CLI 1.147.1 이상 (nodejs24.x·python3.14 빌드 지원)
   node --version       # v24
   python3 --version    # 3.14
   git --version
   ```
2. AWS 자격 증명: 액세스 키를 만들지 않고 **콘솔 자격 증명으로 로그인**합니다 (AWS CLI 권장 방식).
   - 일상 작업은 루트가 아닌 IAM 사용자(MFA 설정, `SignInLocalDevelopmentAccess` 관리형 정책 연결)로 합니다.
   - `aws login` → 브라우저에서 로그인 → `aws sts get-caller-identity` 로 확인
   - SAM CLI 가 `aws login` 세션을 읽지 못하면 `~/.aws/config` 에 아래 프로필을 추가하고
     `export AWS_PROFILE=sam` 후 `sam` 명령을 실행합니다.
     ```ini
     [profile sam]
     credential_process = aws configure export-credentials --profile default --format process
     region = ap-northeast-2
     ```
   - IAM Identity Center 를 쓰는 경우에는 `aws configure sso` / `aws sso login` 을 사용합니다.
3. Bedrock Anthropic 모델 첫 사용 양식(FTU) 제출: 서울 리전 Bedrock 콘솔 → 모델 카탈로그 →
   Claude Sonnet 5 → 사용 사례 제출. 제출 후 **관리자 계정으로 플레이그라운드에서 한 번 호출**합니다.
   서드파티 모델은 계정에서 처음 호출할 때 AWS Marketplace 구독이 자동으로 만들어지는데,
   Lambda 역할에는 Marketplace 권한을 주지 않았기 때문입니다.
4. OpenDART 인증키 발급: https://opendart.fss.or.kr 회원가입 → 인증키 신청 (40자).

> Windows 에서는 Git Bash 또는 WSL 에서 `scripts/*.sh` 를 실행하세요.

## 배포

```bash
cp .env.deploy.example .env.deploy   # 알림 받을 이메일 입력 (Git 에 올라가지 않음)
sam validate --lint
bash scripts/deploy.sh               # sam build + sam deploy (일일 한도 5회, 예산 $5)
bash scripts/set_opendart_key.sh
bash scripts/create_test_user.sh
bash scripts/deploy_frontend.sh      # React 빌드(npm ci·test·build) 후 S3 업로드
bash scripts/ingest.sh               # 3주차: 5개사 2025 사업보고서 수집·분할 (기업당 수십 초)
bash scripts/smoke_test.sh
```

> 공개 저장소이므로 이메일 같은 개인 정보는 `.env.deploy` 에만 둡니다. `samconfig.toml` 과 스크립트에는 넣지 않습니다.

`sam deploy` 가 끝나면 출력(Outputs)에 `ApiUrl`, `FrontendUrl` 이 표시됩니다.
배포 직후 알림 이메일로 오는 **SNS 구독 확인 메일의 링크를 눌러야** 실패 알람을 받을 수 있습니다.
CloudFront 배포 생성에 수 분이 걸릴 수 있습니다.

### 모델 호출이 실패할 때

| 증상 | 조치 |
|---|---|
| `/chat` 이 "첫 사용 양식(FTU)" 안내 반환 | 사전 준비 3번 수행 후 15분 뒤 재시도 |
| "inference profile" 안내 반환 | `BEDROCK_MODEL_ID=global.anthropic.claude-sonnet-5 bash scripts/deploy.sh` |
| S3 Vectors 리소스 생성 실패 | `CREATE_VECTOR_STORE=false bash scripts/deploy.sh` 로 먼저 배포 후 원인 확인 |

### 테스트할 때만 켜는 Bedrock 호출 로그

```bash
bash scripts/bedrock_logging.sh on      # 질문·답변 원문이 CloudWatch Logs 에 7일간 남음
bash scripts/smoke_test.sh
bash scripts/bedrock_logging.sh off     # 테스트가 끝나면 반드시 끄기
```

계정에 이미 관리 이벤트를 받는 다른 CloudTrail 추적이 있다면 `TRAIL_MANAGEMENT_EVENTS=false bash scripts/deploy.sh` 로 배포하세요
(관리 이벤트는 첫 사본만 무료입니다).

## 실행 확인

- 브라우저에서 `FrontendUrl` 접속 → 오른쪽 위 "정상 · 기업 5곳 검색 가능" 확인 (아래 "시스템 상태"에 기업별 chunk 수)
- `scripts/create_test_user.sh` 로 만든 계정으로 로그인 → 예시 질문 버튼으로 질문 → 출처 카드·DART 링크·👍/👎 확인
- 질문 여러 개를 한도 걱정 없이 점검하려면 로컬 검색을 씁니다 (S3 `index/` 를 `.cache/` 로 내려받아 같은 검색 코드를 실행):
  ```bash
  bash scripts/search_local.sh                          # docs/sample-questions.txt 전체
  bash scripts/search_local.sh "카카오 연구개발비용"      # 질문 하나
  ```
- 화면 캡처용으로 질문을 많이 해야 하면 잠시 한도를 올려 배포했다가 되돌립니다: `DAILY_QUESTION_LIMIT=30 bash scripts/deploy.sh`

### 화면만 로컬에서 고칠 때 (AWS 없이)

```bash
cd frontend
npm install
cp public/config.example.js public/config.js   # mock: true → 가짜 API 응답
npm run dev                                      # http://localhost:5173
npm test
```

API 의 CORS 는 CloudFront 주소만 허용하므로, 실제 API 연동 확인은 `deploy_frontend.sh` 로 배포한 주소에서 합니다.

### 수집이 실패할 때

| 증상 | 조치 |
|---|---|
| `OpenDART ... 응답이 zip 이 아닙니다: status 020` | 일일 호출 한도 초과 → 다음 날 재시도 |
| `... 사업보고서를 찾지 못했습니다` | 해당 연도 보고서가 아직 없거나 종목코드 오류 → `YEAR=2024 bash scripts/ingest.sh 코드` |
| `원문에서 섹션을 찾지 못했습니다` | 원문 XML 구조가 다른 경우. `raw/{고유번호}/` 의 zip 을 내려받아 `dart_parser.py` 로 확인 |
| Lambda 시간 초과 | 기업 하나씩 실행: `bash scripts/ingest.sh 005930` |

## 비용과 정리

DynamoDB·Lambda·API Gateway 는 사용량 과금이라 테스트 수준에서는 비용이 거의 없습니다.
`/chat` 은 (생성을 켜면) 모델 호출 비용이 생기므로 Cognito 로그인 사용자만 호출할 수 있고, 사용자당 하루 5회(`DailyQuestionLimit`)로 제한합니다.
월 비용이 $5 예산의 80%를 넘거나 넘을 것으로 예측되면 AWS Budgets 가 이메일을 보냅니다 (알림만 쓰는 예산은 무료).
과제가 끝나면 다음으로 모두 삭제합니다.

```bash
python scripts/cleanup.py                       # 버킷 비우기 (확인 후 삭제)
sam delete --stack-name dart-career-rag-dev --region ap-northeast-2
```

## 테스트

```bash
python -m unittest discover -s tests/collector -v
node --test tests/qa/*.test.mjs
```
