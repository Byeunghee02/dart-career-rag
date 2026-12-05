# 작업 인계 메모 (2026-12-02 기준)

claude.ai 대화에서 진행하던 작업을 로컬 Claude Code 로 옮기면서 남기는 현재 상태와 남은 일.
설계 기준은 1주차 서비스 기획서이고, 기획서와 다른 점·결정 이력은 `docs/plan-alignment.md` 에 있다.

## 현재 상태

- **배포됨 (계정 A, 서울)**: 스택 `dart-career-rag-dev`. 웹은 CloudFront 주소(스택 출력 `FrontendUrl`).
- **수집·적재**: 5개사(네이버·카카오·삼성전자·SK하이닉스·크래프톤) 2025 사업보고서, chunk 4,430개 (재무제표 주석 제외).
  `parsed/{고유번호}/2025/A001/*.txt` + `.metadata.json`(KB 형식), 검색용 묶음 `index/`, 최근 365일 공시 목록 → DynamoDB.
- **검색**: 질의응답 Lambda 안 BM25 (`src/qa/search.mjs`). 계정 A 의 Bedrock 이 막혀 있어(Error 002, 결제 수단 없음·프리티어 종료)
  Knowledge Bases·Titan 은 아직 없음.
- **생성**: 다른 계정(B)의 Bedrock 을 교차 계정 IAM 역할로 빌려 씀. 모델 `global.anthropic.claude-sonnet-4-6`.
  설정값(역할 ARN, 외부 ID)은 `.env.deploy` 에만 있다 (Git 에 없음, 별도 백업 필요). 절차: `docs/cross-account-bedrock.md`.
  2026-12-01 smoke test 에서 `mode: generation` 확인.
- **웹**: React(Vite), `frontend/`. 개발 모드 mock: `cp public/config.example.js public/config.js && npm run dev`.

## 개발 환경 주의

- Windows + WSL(Ubuntu). Node 24 는 **nvm** 으로 WSL 안에 설치 (Windows 쪽 npm 이 잡히면 `node:path` 오류).
- 프로젝트를 `/mnt/e` 에 두면 `sam build`(npm install)가 매우 느리다 → WSL 홈(`~/dart-career-rag`)에서 작업.
- git 은 WSL 에서 실행 (`.gitattributes` 로 LF 고정). PowerShell git 으로 커밋하지 않는다.
- AWS CLI·SAM CLI 설치용 압축 폴더(`aws/`, `sam-installation/`)를 프로젝트 안에 두지 않는다.
- 배포: `bash scripts/deploy.sh`(템플릿·백엔드) / `bash scripts/deploy_frontend.sh`(웹). 수집: `bash scripts/ingest.sh`.
- 검색 점검(일일 한도와 무관): `bash scripts/search_local.sh ["질문"]` — `docs/sample-questions.txt` 를 돌린다.
- 하루 질문 한도 5회. 캡처 등으로 많이 물어봐야 하면 `DAILY_QUESTION_LIMIT=30 bash scripts/deploy.sh` 후 되돌린다.

## 남은 일

### 3주차 마감 (2026-12-02 완료)
- 3주차 보고서(docx)는 작성 완료. 학번·이름이 들어 있어 저장소에 올리지 않는다 (작성자 로컬 Downloads 폴더).
  실행 화면 캡처(F1~F7), 검색 개선 전후 비교, 디버깅 이력 10건(현상 → 원인 → 수정 → 확인) 포함.
- 검색 품질 개선 완료: 「II. 사업의 내용」 누락(파서가 `<LIBRARY>` 안을 버림) 수정·재수집, BM25 보정.
  상세와 전후 비교는 `docs/search-quality.md`.
- PR #1(`claude/planning-docs-review-efdaad`)에 F2·F5 생성 형식과 검색 개선이 들어 있다. dev 스택은 이 브랜치 코드로 배포된 상태(하루 한도 5).
  병합 후 `~/dart-career-rag` 를 main 으로 되돌린다.

### 4주차 (2026-12-05)
- 운영 모니터링 추가(브랜치 `claude/week4-monitoring`): EMF 지표, 대시보드 `dart-career-rag-dev-ops`, 알람 3개, Logs Insights 쿼리 4개.
- 테스트 트래픽: `bash scripts/traffic.sh`(비밀번호 입력 필요, 하루 한도를 40 정도로 올려서 실행) → `python3 scripts/traffic_report.py <jsonl>`.
- 4주차 보고서(docx)는 작성 완료, 저장소에 올리지 않음.
- **바로 할 일**: 알림 SNS 구독이 0건 → 구독을 다시 만들고 확인 메일을 눌러야 알람이 동작한다.
- 품질 개선 후보(보고서 7.2): 근거 판정에 동의어 포함·동사 제외, 캡션·주석 chunk 병합, 수치 단위 변환 금지 규칙, 인용된 출처 카드만 표시.

### 4주차 이후
- 나머지 15개사, 2023~2024 사업보고서·2026 반기보고서 적재, 질문의 연도 추출
- 응답 스트리밍(ConverseStream, `[NO_EVIDENCE]` 버퍼링), Lambda timeout 60초
- 평가셋 170문항(F1 40, F2 10, F3 40, F4 20, F5 20, F6 40)과 dev 세트로 근거 부족 임계값(지금 0.4 임시) 재설정
- 계정 A 의 Bedrock 이 풀리면: parsed/ 를 KB 데이터 소스로 연결(Titan V2, S3 Vectors) → `search()` 를 Retrieve 로 교체하거나 BM25 와 hybrid
- 가이드 문서(M) 수동 업로드
- **미결정**: F4(최근 이슈)를 위해 공시 목록만 매일 수집할지, 스케줄을 2027년 3월까지 모두 꺼 둘지

## 보안·공개 저장소 규칙
- 공개 저장소다. 이메일·외부 ID·계정별 ARN 은 `.env.deploy` 에만 둔다.
- 보고서(docx, 학번·이름 포함)는 저장소에 올리지 않는다.
