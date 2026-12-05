// 순수 함수 모음 (AWS SDK 의존 없음) — tests/qa 에서 단위 테스트한다.

export const MAX_QUESTION_LENGTH = 500;

export function response(statusCode, body, origin = '*') {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    },
    body: JSON.stringify(body),
  };
}

function parseJsonBody(event) {
  let raw = event?.body ?? '';
  if (event?.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
  try {
    return { data: raw ? JSON.parse(raw) : {} };
  } catch {
    return { error: '요청 본문이 JSON 형식이 아닙니다.' };
  }
}

/** API Gateway 이벤트 body 에서 question 을 꺼내 검증한다. */
export function parseQuestion(event) {
  const { data, error } = parseJsonBody(event);
  if (error) return { error };
  const question = typeof data.question === 'string' ? data.question.trim() : '';
  if (!question) return { error: 'question 필드가 비어 있습니다.' };
  if (question.length > MAX_QUESTION_LENGTH) {
    return { error: `question 은 ${MAX_QUESTION_LENGTH}자 이하로 보내 주세요.` };
  }
  return { question };
}

/** /feedback 본문: { logId: "<대화 로그 ts>", rating: "up" | "down" } */
export function parseFeedback(event) {
  const { data, error } = parseJsonBody(event);
  if (error) return { error };
  const logId = typeof data.logId === 'string' ? data.logId : '';
  if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(logId)) return { error: 'logId 형식이 올바르지 않습니다.' };
  if (!['up', 'down'].includes(data.rating)) return { error: 'rating 은 up 또는 down 이어야 합니다.' };
  return { logId, rating: data.rating };
}

/** Cognito authorizer 가 검증한 토큰의 sub (사용자 ID). 없으면 null. */
export function userIdFrom(event) {
  return event?.requestContext?.authorizer?.claims?.sub ?? null;
}

export const NO_EVIDENCE = '[NO_EVIDENCE]';

// 기획서 ④ 답변 생성: 검색된 출처만 근거로, 문장마다 출처 번호, 근거 부족이면 답변 맨 앞에 [NO_EVIDENCE]
const BASE_RULES = [
  '당신은 취업 준비생을 위한 DART 공시 기반 기업분석 도우미입니다.',
  '규칙:',
  '1. 사용자 메시지에 주어진 [출처 n] 내용만 근거로 답합니다. 출처에 없는 사실, 추측, 일반 상식으로 보충하지 않습니다.',
  '2. 문장마다 근거가 된 출처 번호를 마침표 앞에 숫자만 대괄호로 붙입니다. 예: 직원 수는 128,881명입니다 [2]. ("[출처 2]" 처럼 쓰지 않습니다)',
  '3. 숫자는 출처에 적힌 값과 단위를 그대로 씁니다. 백만원을 억원으로 바꾸는 식의 단위 변환을 하지 않습니다(예: 14,423백만원). 계산이 필요하면 계산식을 함께 보여 줍니다.',
  '3-1. 표에 여러 연도·기수(제57기, 2024년 12월 등)가 있으면 값마다 해당 연도·기수를 함께 쓰고, 다른 연도의 값을 섞지 않습니다.',
  `4. 출처로 질문에 답할 수 없으면 답변 맨 앞에 ${NO_EVIDENCE} 를 쓰고, 어떤 정보가 없는지 한 문장으로만 말합니다.`,
  '5. 투자 권유나 채용 합격 가능성 판단은 하지 않습니다.',
];

// 의도별 답변 형식 (기획서 3장 F1·F2·F5). 화면(frontend/src/lib/text.js parseAnswerBlocks)이 이 형식을 그린다.
const FORMAT_RULES = {
  single: [
    '6. 한국어로 5문장 이내로 답합니다. 굵게(**), 제목(#), 목록 기호 같은 마크다운 서식은 쓰지 않습니다.',
  ],
  // F2 기업 비교: 기업별로 정리된 비교 표, 표의 각 항목에 출처 표시
  compare: [
    '6. 답변은 기업별 비교 표 하나와 그 아래 요약 1~2문장으로 씁니다.',
    '7. 표는 파이프(|) 형식입니다. 첫 줄은 "| 항목 | 기업1 | 기업2 |" 처럼 항목 열 뒤에 비교 기업을 사용자 메시지의 「비교 기업」 순서대로 두고, 둘째 줄은 "|---|---|---|" 입니다.',
    '8. 행은 질문과 관련된 비교 항목 3~6개입니다. 칸마다 짧은 구절로 쓰고 끝에 출처 번호를 붙입니다. 예: | 주력 사업 | 메모리 반도체 [1] | 검색·광고 [5] |',
    '9. 출처에 없는 칸은 "공시에서 찾지 못함" 이라고 쓰고 출처 번호를 붙이지 않습니다.',
    '10. 표 밖에서는 굵게(**), 제목(#), 목록 기호 같은 마크다운 서식을 쓰지 않습니다.',
  ],
  // F5 면접 대비: 보고서 내용에 근거한 예상 질문 3~5개와 각 질문의 근거 문단
  interview: [
    '6. 출처 내용을 바탕으로 이 회사 면접에서 나올 만한 예상 질문 3~5개를 만듭니다. 질문은 사업 구조, 주력 제품, 연구개발, 경쟁 환경처럼 공시에 나온 사실을 지원자가 이해했는지 묻는 내용입니다.',
    '7. 질문마다 두 줄로 씁니다. 첫 줄은 "1. 질문 내용?" 처럼 번호와 질문, 둘째 줄은 "근거: " 로 시작해 질문의 바탕이 된 공시 사실을 한 문장으로 쓰고 출처 번호를 붙입니다.',
    '8. 질문 사이에는 빈 줄을 하나 둡니다. 굵게(**), 제목(#), 구분선(---) 같은 다른 마크다운 서식은 쓰지 않습니다.',
    '9. 안내 문장 없이 첫 줄을 바로 "1." 로 시작합니다.',
  ],
};

/** 의도(search() 의 intent)에 맞는 시스템 프롬프트. 모르는 의도는 일반 질문 형식. */
export function systemPromptFor(intent) {
  return [...BASE_RULES, ...(FORMAT_RULES[intent] ?? FORMAT_RULES.single)].join('\n');
}

export const SYSTEM_PROMPT = systemPromptFor('single');

/** 의도별 최대 출력 token. 표·질문 목록은 일반 답변보다 길다. */
export function maxTokensFor(intent) {
  return intent === 'compare' || intent === 'interview' ? 1200 : 800;
}

/** 검색 결과(hits)로 모델 입력을 만든다. 비교 질문은 표 열 순서를 정하도록 비교 기업을 앞에 적는다. */
export function buildUserPrompt(question, hits, { intent, companies = [] } = {}) {
  const sources = hits
    .map((h, i) => `[출처 ${i + 1}] ${h.corp_name} ${h.report_nm} / ${h.section}\n${h.text.slice(h.text.indexOf('\n') + 1)}`)
    .join('\n\n');
  const head = intent === 'compare' && companies.length ? `비교 기업: ${companies.join(', ')}\n` : '';
  return `질문: ${question}\n${head}\n${sources}`;
}

/** 모델이 규칙과 다르게 쓴 인용·서식을 화면 형식으로 맞춘다: "[출처 2]" → "[2]", "**강조**" → "강조" */
export function normalizeAnswer(text) {
  return String(text ?? '')
    .replace(/\[\s*출처\s*(\d{1,2})\s*\]/g, '[$1]')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\.\s*(\[\d{1,2}\](?:\s*\[\d{1,2}\])*)/g, ' $1.')
    .replace(/^\s*-{3,}\s*$/gm, '') // 마크다운 구분선 (4주차)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 모델 출력에서 근거 부족 표시를 떼어 낸다. */
export function parseGenerated(text) {
  const t = normalizeAnswer(text);
  if (t.startsWith(NO_EVIDENCE)) {
    const rest = t.slice(NO_EVIDENCE.length).trim();
    return { noEvidence: true, answer: rest || '공시에서 질문에 답할 근거를 찾지 못했습니다.' };
  }
  return { noEvidence: false, answer: t };
}

/** 응답·로그에 넣을 출처 정보 (본문 전체는 빼고 발췌만). */
export function toSources(hits) {
  return hits.map((h, i) => ({
    n: i + 1,
    id: h.id,
    corp_name: h.corp_name,
    report_nm: h.report_nm,
    section: h.section,
    type: h.type,
    url: h.url,
    score: h.score,
    rcept_dt: h.rcept_dt,
    snippet: h.snippet,
  }));
}

/** Bedrock Converse 응답에서 텍스트만 이어 붙인다. */
export function extractText(converseOutput) {
  const blocks = converseOutput?.output?.message?.content ?? [];
  return blocks.map((b) => b.text ?? '').join('').trim();
}

/** Bedrock 오류를 사용자가 조치할 수 있는 안내로 바꾼다. */
export function explainBedrockError(err) {
  const name = err?.name ?? 'Error';
  const msg = String(err?.message ?? '');
  if (name === 'ResourceNotFoundException' && /use case/i.test(msg)) {
    return 'Anthropic 모델 첫 사용 양식(FTU)이 제출되지 않았습니다. Bedrock 콘솔의 모델 카탈로그에서 제출한 뒤 15분 후 다시 시도하세요.';
  }
  if (/not allowed for this account/i.test(msg)) {
    return '이 AWS 계정은 Bedrock 모델 사용이 제한되어 있습니다(Error 002). AWS Support 에 계정 제한 해제를 요청해야 합니다.';
  }
  if (/sts:AssumeRole|AssumeRole/i.test(msg) || name === 'CredentialsProviderError') {
    return '다른 계정의 Bedrock 역할을 맡지 못했습니다. 그 계정 역할의 신뢰 정책(질의응답 Lambda 역할 ARN, 외부 ID)을 확인하세요.';
  }
  if (name === 'AccessDeniedException') {
    return '모델 호출 권한이 없습니다. IAM 정책의 모델 ARN 또는 Bedrock 모델 접근 상태를 확인하세요.';
  }
  if (name === 'ValidationException' && /inference profile/i.test(msg)) {
    return '이 리전에서는 해당 모델 ID로 직접 호출할 수 없습니다. BedrockModelId 파라미터를 global.anthropic.claude-sonnet-5 로 바꿔 다시 배포하세요.';
  }
  if (name === 'ThrottlingException') {
    return '모델 호출 한도에 걸렸습니다. 잠시 후 다시 시도하세요.';
  }
  return `모델 호출 중 오류가 발생했습니다 (${name}).`;
}

export function todayKst(now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return kst.toISOString().slice(0, 10);
}

export function ttlAfterDays(days, now = new Date()) {
  return Math.floor(now.getTime() / 1000) + days * 24 * 60 * 60;
}

/** 기획서 '공통. 로그 기록' 필드: 질문, 근거 파일 경로, 답변, 응답 시간, 답변 불가 여부, 피드백 */
export function buildLogItem({ userId, ts, question, answer, sources = [], noEvidence = false, latencyMs, modelId }) {
  return {
    userId,
    ts,
    question,
    answer,
    sources,
    noEvidence,
    feedback: null,
    latencyMs,
    modelId,
    expiresAt: ttlAfterDays(90, new Date(ts)),
  };
}

// ---------------------------------------------------------------- 운영 지표 (4주차)
export const METRIC_NAMESPACE = 'DartCareerRag';

/**
 * /chat 한 건의 운영 지표를 CloudWatch Embedded Metric Format(EMF) 로그 한 줄로 만든다.
 * Lambda 가 console.log 로 내보내면 CloudWatch 가 지표로 바꾼다 (PutMetricData 호출·권한 불필요).
 * 차원은 Stage 하나만 둬서 사용자 지표 수를 9개로 유지한다 (무료 10개 이내).
 * 의도·답변 불가 사유·기업은 차원이 아닌 속성으로 남겨 Logs Insights 로 나눠 본다. 질문 원문은 넣지 않는다.
 */
export function buildChatMetrics({
  stage, intent, mode, reason, noEvidence, latencyMs, retrievalMs = null, generation = null,
  generationError = false, sources = 0, companies = [], unverifiedNumbers = 0, now = Date.now(),
}) {
  const metrics = [
    ['Questions', 'Count'], ['NoEvidence', 'Count'], ['LatencyMs', 'Milliseconds'], ['RetrievalMs', 'Milliseconds'],
    ['GenerationMs', 'Milliseconds'], ['InputTokens', 'Count'], ['OutputTokens', 'Count'], ['GenerationErrors', 'Count'],
    ['UnverifiedNumbers', 'Count'],
  ];
  const values = {
    Questions: 1,
    NoEvidence: noEvidence ? 1 : 0,
    LatencyMs: latencyMs,
    RetrievalMs: retrievalMs ?? latencyMs,
    GenerationErrors: generationError ? 1 : 0,
  };
  if (generation) {
    values.GenerationMs = generation.ms;
    values.InputTokens = generation.inputTokens ?? 0;
    values.OutputTokens = generation.outputTokens ?? 0;
    values.UnverifiedNumbers = unverifiedNumbers;
  }
  const present = metrics.filter(([name]) => values[name] !== undefined);
  return {
    _aws: {
      Timestamp: now,
      CloudWatchMetrics: [{
        Namespace: METRIC_NAMESPACE,
        Dimensions: [['Stage']],
        Metrics: present.map(([Name, Unit]) => ({ Name, Unit })),
      }],
    },
    Stage: stage,
    event: 'chat',
    intent,
    mode,
    reason: reason ?? null,
    sources,
    companies,
    ...values,
  };
}

/** Bedrock Converse 응답의 token 사용량 */
export function usageOf(converseOutput) {
  const u = converseOutput?.usage ?? {};
  return { inputTokens: u.inputTokens ?? 0, outputTokens: u.outputTokens ?? 0 };
}

// ---------------------------------------------------------------- 숫자 검증 (4주차)
const NUM_RE = /\d[\d,]*(?:\.\d+)?/g;
const digitsOf = (x) => x.replace(/,/g, '');

/**
 * 생성 답변의 숫자 중 근거(hits 본문)에 그대로 없는 것을 찾는다. 단위 변환·다른 연도 값 혼용을 잡기 위한 경고용이다.
 * 인용 번호 [n], 두 자리 이하 숫자, 연도(1900~2099)는 검사하지 않는다. 계산 결과(배율·차이)도 걸릴 수 있으므로 오류 판정이 아니라 표시용.
 */
export function findUnverifiedNumbers(answer, hits) {
  const evidence = new Set((hits.map((h) => h.text).join('\n').match(NUM_RE) ?? []).map(digitsOf));
  const text = String(answer ?? '').replace(/\[\d{1,2}\]/g, ' ');
  const out = [];
  for (const raw of text.match(NUM_RE) ?? []) {
    const n = digitsOf(raw);
    const intPart = n.split('.')[0];
    if (intPart.length <= 2 && !n.includes('.')) continue;
    if (/^(19|20)\d\d$/.test(n)) continue;
    if (!evidence.has(n) && !out.includes(raw)) out.push(raw);
  }
  return out;
}
