# CLAUDE.md — dart-career-rag

Claude Code 가 이 저장소에서 작업할 때 따르는 규칙입니다.

**작업을 시작하기 전에 `docs/handoff.md`(현재 상태·남은 일)와 `docs/plan-alignment.md`(기획서 대비 차이·결정 기록)를 읽는다.**

## 프로젝트
- DART 공시 기반 취업 준비생용 기업분석 RAG 챗봇 (클라우드 아키텍처 수업 프로젝트)
- 리전: ap-northeast-2 (서울). 스택 이름: dart-career-rag-dev
- 인프라는 모두 `template.yaml` (AWS SAM) 로 관리한다. 콘솔에서 직접 만든 리소스는 템플릿에 반영한다.

## 구조
- `src/qa/` 질의응답 Lambda (Node.js 24 런타임 nodejs24.x, ES modules, async 핸들러만 사용). AWS SDK 를 쓰지 않는 로직은 `lib.mjs`·`search.mjs` 에 두고 테스트한다.
- 검색은 지금 BM25(`search.mjs`)다. 계정 A 의 Bedrock 제한(Error 002)이 풀리면 Knowledge Bases Retrieve 로 바꾼다. 생성은 `EnableGeneration` 파라미터로 켜고, 지금은 교차 계정 역할(`BedrockRoleArn`)로 계정 B 의 Claude Sonnet 4.6 을 쓴다.
- `src/collector/` OpenDART 수집 Lambda (Python 3.14). 외부 라이브러리 없이 표준 라이브러리 + boto3 만 사용. 원문 분할은 `dart_parser.py`(html.parser 기반, DART XML 의 비표준 문법 허용).
- `frontend/` React(Vite) 화면. 런타임 설정 `config.js` 는 배포 스크립트가 `dist/` 에 생성하므로 커밋하지 않는다. 텍스트 처리 로직은 `src/lib/text.js` 에 두고 `npm test`(vitest)로 테스트한다.

## 명령
- 검증: `sam validate --lint`
- 빌드·배포: `bash scripts/deploy.sh` (알림 이메일은 `.env.deploy` 에서 읽음)
- 테스트: `python -m unittest discover -s tests/collector -v` / `node --test tests/qa/*.test.mjs` / `cd frontend && npm test`
- 수집: `bash scripts/ingest.sh [종목코드...]`
- 점검: `bash scripts/smoke_test.sh` / 검색 디버깅: `bash scripts/search_local.sh "질문"`

## 규칙
- 공개 저장소다. 이메일 등 개인 정보는 `.env.deploy`(gitignore)에만 두고 커밋하는 파일에 쓰지 않는다.
- 설계 기준은 1주차 서비스 기획서다. 기획서와 다르게 구현해야 하면 `docs/plan-alignment.md` 에 이유와 함께 기록한다.
- 비밀 정보(OpenDART 키, AWS 자격 증명, Cognito 토큰·비밀번호)를 코드·로그·커밋에 절대 넣지 않는다. 키는 Secrets Manager 에서만 읽는다.
- IAM 권한은 SAM 정책 템플릿으로 함수별 최소 권한을 유지한다. `*` 리소스 권한을 추가하지 않는다.
- 사용자에게 보이는 메시지는 한국어로 쓴다. NLP·AWS 용어(chunk, embedding, RAG 등)는 원어 그대로 쓴다.
- `sam deploy`, 리소스 삭제, 비밀 값 변경처럼 AWS 계정에 영향을 주는 명령은 실행 전에 사용자에게 확인받는다.
- 기능을 바꾸면 관련 단위 테스트를 함께 수정하고 통과를 확인한 뒤 커밋한다.
