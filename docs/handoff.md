# 작업 인계 메모 (2026-12-01 기준)

claude.ai 대화에서 진행하던 작업을 로컬 Claude Code 로 옮기면서 남기는 현재 상태와 남은 일.
설계 기준은 1주차 서비스 기획서이고, 기획서와 다른 점·결정 이력은 `docs/plan-alignment.md` 에 있다.

## 현재 상태

- **배포됨 (계정 A, 서울)**: 스택 `dart-career-rag-dev`. 웹은 CloudFront 주소(스택 출력 `FrontendUrl`).
- **수집·적재**: 5개사(네이버·카카오·삼성전자·SK하이닉스·크래프톤) 2025 사업보고서, chunk 2,724개.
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

### 3주차 마감용
1. **3주차 보고서(docx, 템플릿 없음)**: MVP 실행 화면 캡처 + 디버깅 이력서 + GitHub 주소 + 서비스 접속 주소 + 주요 기능 실행 결과.
   디버깅 이력서에 넣을 오류 (현상 → 원인 → 수정 → 확인):
   - WSL 에서 `sam build` 실패 `Cannot find module 'node:path'` → Windows npm 을 오래된 Linux node 가 실행 → nvm 으로 Node 24 설치
   - PowerShell `git add` 에 `aws/dist/...` 수천 개·CRLF 경고 → CLI 설치 압축 폴더가 프로젝트 안에 있음, PowerShell git → 폴더 삭제, WSL git, `.gitattributes`
   - `.env.deploy` 삭제됨 → 다시 생성 (gitignore 대상이라 저장소에 없음)
   - `ingest.sh` 에서 `KeyError: 'corp_name'` → patch 적용 후 재배포를 안 해서 2주차 Lambda 가 `action` 을 무시하고 목록 수집만 함 → 재배포, 스크립트가 원인 안내하도록 수정
   - Bedrock `Error 002: Access to Bedrock models is not allowed for this account` (Nova 포함 전 모델) → 계정 단위 제한(결제 수단 없음·프리티어 종료) → 검색 전용 모드로 MVP, 이후 교차 계정 역할로 B 계정 Bedrock 사용
   - 생성 호출 `모델 호출 권한이 없습니다` → 교차 계정 patch 미적용 상태로 배포(`/health` 에 `bedrockAccount` 없음, 빌드 로그 `Manifest is not changed`) → patch 적용·재배포
   - 생성 답변 인용이 `[출처 2]`·`**굵게**` → 프롬프트 규칙 강화 + `normalizeAnswer` 로 `[2]` 형식 정규화
   - 검색 품질 문제(아래) 와 개선 전후 비교
2. **검색 품질 개선 (BM25)** — `search_local.sh` 결과에서 확인된 문제:
   - "네이버의 주요 사업은?" 상위 5개가 모두 무관(작성기준일 이후 사항, 직원 현황, 주주) → 흔한 단어(주요·사업)만 맞는 짧은 chunk 가 이김
   - "삼성전자 사업부문별 주요 제품" 1·2위가 재고자산 표 → 「주요 제품 및 서비스」 섹션 제목이 점수에 반영되지 않음
   - 비교 질문에서 카카오 쪽이 임원 명단, 네이버 쪽 같은 표 중복
   - 소제목만 모인 짧은 chunk 가 BM25 길이 보정으로 상위에 옴
   - 개선안: 섹션 경로에 질문 핵심어가 있으면 가점, 질문 표현 → 섹션명 확장(주요 사업→사업의 개요, 연봉→1인 평균 급여액 등),
     짧은 chunk 길이 하한, 같은 본문 중복 제거, `search_local.mjs` 에 F4 분기 표시.
     변경 전후를 `docs/sample-questions.txt` 로 비교해 보고서에 넣는다.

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
