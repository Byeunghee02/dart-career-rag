// 개발용 가짜 API: AWS 없이 화면 흐름을 확인한다 (npm run dev + public/config.js 의 mock: true).
const companies = [
  { stock: '005930', corp_name: '삼성전자', report_nm: '사업보고서 (2025.12)', chunks: 643, aliases: ['삼성전자', '삼전'] },
  { stock: '000660', corp_name: 'SK하이닉스', report_nm: '사업보고서 (2025.12)', chunks: 599, aliases: ['sk하이닉스', '하이닉스'] },
  { stock: '035720', corp_name: '카카오', report_nm: '사업보고서 (2025.12)', chunks: 592, aliases: ['카카오'] },
  { stock: '035420', corp_name: 'NAVER', report_nm: '사업보고서 (2025.12)', chunks: 404, aliases: ['네이버', 'naver'] },
  { stock: '259960', corp_name: '크래프톤', report_nm: '[기재정정]사업보고서 (2025.12)', chunks: 486, aliases: ['크래프톤'] },
];
const names = companies.map((c) => c.corp_name).join(', ');
const url = 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20260310000001';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let used = 0;

function src(n, corp, section, type, snippet) {
  return { n, id: `m${n}`, corp_name: corp, report_nm: '사업보고서 (2025.12)', section, type, url, score: 10 - n, rcept_dt: '20260310', snippet };
}

function answerFor(q) {
  const base = { logId: new Date().toISOString(), generationError: null, retrievalMs: 12, latencyMs: 180 };
  const corp = companies.find((c) => [c.corp_name, ...c.aliases].some((a) => q.toLowerCase().includes(a.toLowerCase())));
  if (!corp) {
    return { ...base, mode: 'bm25', noEvidence: true, reason: 'no_company', sources: [], answer: `제공된 공시 문서에서 근거를 찾지 못했습니다.\n질문에서 기업명을 찾지 못했습니다. 기업명을 넣어 질문해 주세요.\n검색할 수 있는 기업: ${names}\n이런 질문을 해 보세요: 「삼성전자 직원 수와 평균 근속연수는?」, 「삼성전자의 주요 사업은?」, 「삼성전자 최근 6개월 주요 공시」` };
  }
  if (/공시|이슈/.test(q)) {
    return {
      ...base, mode: 'disclosure-list', noEvidence: false, intent: 'recent',
      answer: `${corp.corp_name}의 최근 6개월 공시는 3건입니다 (임원·주요주주 지분 변동 신고 41건은 제외). 각 공시의 DART 원문 링크를 확인하세요.`,
      sources: [
        { n: 1, id: 'd1', corp_name: corp.corp_name, report_nm: '분기보고서 (2026.09)', section: '접수일 2026-11-16 · 제출인 ' + corp.corp_name, type: 'disclosure', url, snippet: '2026-11-16  분기보고서 (2026.09)' },
        { n: 2, id: 'd2', corp_name: corp.corp_name, report_nm: '기업설명회(IR)개최(안내공시)', section: '접수일 2026-10-24 · 제출인 ' + corp.corp_name, type: 'disclosure', url, snippet: '2026-10-24  기업설명회(IR)개최(안내공시)' },
        { n: 3, id: 'd3', corp_name: corp.corp_name, report_nm: '[기재정정]반기보고서 (2026.06)', section: '접수일 2026-08-30 · 제출인 ' + corp.corp_name, type: 'disclosure', url, snippet: '2026-08-30  [기재정정]반기보고서 (2026.06)  (정정 공시)' },
      ],
    };
  }
  if (/합격|확률|식당/.test(q)) {
    return { ...base, mode: 'bm25', noEvidence: true, reason: 'low_match', sources: [], answer: `제공된 공시 문서에서 근거를 찾지 못했습니다.\n질문과 관련된 내용이 공시에 없거나, 표현이 달라 찾지 못했습니다.\n검색할 수 있는 기업: ${names}\n이런 질문을 해 보세요: 「${corp.corp_name} 직원 수와 평균 근속연수는?」, 「${corp.corp_name}의 주요 사업은?」` };
  }
  const sources = [
    src(1, corp.corp_name, '정기보고서 주요정보 > 직원 현황', 'keyinfo', 'DX 남: 정규직 37,787명, 기간제 332명, 합계 38,119명, 평균 근속연수 17.4\nDX 여: 정규직 12,588명, 기간제 110명, 합계 12,698명, 평균 근속연수 14.4'),
    src(2, corp.corp_name, 'VIII. 임원 및 직원 등에 관한 사항 > 1. 임원 및 직원 등의 현황', 'table', '사업부문 | 성별 | 직원 수 | 평균 근속연수 | 1인평균급여액\nDX | 남 | 38,119 | 17.4 | 135\n합 계 | - | 125,000 | 15.2 | 130'),
    src(3, corp.corp_name, 'II. 사업의 내용 > 1. 사업의 개요', 'text', '당사는 본사를 거점으로 한국과 DX 부문 산하 해외 9개 지역총괄, DS 부문 산하 해외 5개 지역총괄의 생산·판매법인을 운영하고 있습니다.'),
  ];
  if (/생성|ai/i.test(q) && /비교/.test(q)) {
    const other = companies.find((c) => c !== corp && [c.corp_name, ...c.aliases].some((x) => q.toLowerCase().includes(x.toLowerCase()))) ?? companies[1];
    return {
      ...base, mode: 'generation', noEvidence: false, intent: 'compare', sources,
      answer: `| 항목 | ${corp.corp_name} | ${other.corp_name} |
|---|---|---|
| 사업 구성 | DX·DS 부문 [3] | 공시에서 찾지 못함 |
| 직원 수 | 125,000명 [2] | 공시에서 찾지 못함 |
| 평균 근속연수 | 15.2년 [2] | 공시에서 찾지 못함 |

${corp.corp_name}은 직원 수와 근속연수가 공시에 나와 있습니다 [2].`,
    };
  }
  if (/생성|ai/i.test(q) && /면접/.test(q)) {
    return {
      ...base, mode: 'generation', noEvidence: false, intent: 'interview', sources,
      answer: `1. DX 부문과 DS 부문은 각각 어떤 사업을 하나요?
근거: 회사는 DX 부문과 DS 부문 산하 해외 지역총괄을 운영합니다 [3].

2. 사업부문별 인력 구성에서 무엇을 알 수 있나요?
근거: DX 부문 남성 직원은 38,119명입니다 [1].

3. 평균 근속연수 15.2년은 어떤 의미라고 보나요?
근거: 전체 평균 근속연수는 15.2년입니다 [2].`,
    };
  }
  if (/생성|ai/i.test(q)) {
    return { ...base, mode: 'generation', noEvidence: false, sources, answer: `${corp.corp_name}의 2025년 말 직원 수는 DX 부문 남성 38,119명, 여성 12,698명입니다 [1]. 전체 평균 근속연수는 15.2년입니다 [2]. 사업은 DX 부문과 DS 부문으로 나뉩니다 [3].` };
  }
  return { ...base, mode: 'bm25', noEvidence: false, sources, answer: `${corp.corp_name} ${corp.report_nm}에서 질문과 관련된 부분 3곳을 찾았습니다. 아래 출처의 발췌와 DART 원문을 확인하세요.` };
}

export function createMockApi() {
  return {
    async login(email) {
      await wait(300);
      if (!email) throw new Error('이메일을 입력하세요.');
      return 'mock-token';
    },
    async health() {
      await wait(200);
      return {
        status: 'ok', service: 'dart-career-rag', stage: 'dev', region: 'ap-northeast-2', modelId: 'anthropic.claude-sonnet-5',
        generation: false, bedrockAccount: 'self', dailyLimit: 5, time: new Date().toISOString(),
        checks: [
          { name: 'dynamodb:chat-log', ok: true, ms: 41 }, { name: 'dynamodb:usage', ok: true, ms: 38 },
          { name: 'dynamodb:disclosure', ok: true, ms: 40 },
          { name: 's3:search-index', ok: true, ms: 870, detail: { chunks: 2724, companies } },
        ],
      };
    },
    async chat(_token, question) {
      await wait(700);
      used += 1;
      if (used > 5) {
        const { ApiError } = await import('./api.js');
        throw new ApiError(429, '오늘 질문 한도(5회)를 모두 사용했습니다. 내일 다시 이용해 주세요.');
      }
      return { ...answerFor(question), usedToday: used, dailyLimit: 5 };
    },
    async feedback(_token, logId, rating) {
      await wait(200);
      return { ok: true, logId, rating };
    },
  };
}
