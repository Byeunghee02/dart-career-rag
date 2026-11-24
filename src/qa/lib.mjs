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

export const SYSTEM_PROMPT =
  '당신은 DART 공시 기반 기업분석 챗봇의 연결 테스트용 응답기입니다. ' +
  '아직 공시 문서가 연결되지 않았으므로 기업에 대한 사실을 지어내지 말고, ' +
  '질문을 받았다는 사실과 연결 상태를 한두 문장의 한국어로 답하세요.';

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
