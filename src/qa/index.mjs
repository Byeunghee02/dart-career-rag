// 질의응답 Lambda (2주차: 기본 실행 확인용)
//  GET  /health   : 환경 변수와 DynamoDB 접근 권한 점검 (인증 없음)
//  POST /chat     : Cognito 인증 → 사용자별 일일 질문 수 확인 → Bedrock Claude 호출 → 대화 로그 저장
//  POST /feedback : Cognito 인증 → 대화 로그에 👍/👎 기록
// 3주차 이후: Knowledge Bases 검색, 근거 부족 판정, ConverseStream + 응답 스트리밍
import { DynamoDBClient, DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import {
  response, parseQuestion, parseFeedback, userIdFrom, SYSTEM_PROMPT, extractText,
  explainBedrockError, todayKst, ttlAfterDays, buildLogItem,
} from './lib.mjs';

const ddb = new DynamoDBClient({});
const doc = DynamoDBDocumentClient.from(ddb);
const bedrock = new BedrockRuntimeClient({});

const {
  STAGE, MODEL_ID, CHAT_LOG_TABLE, USAGE_TABLE, DISCLOSURE_TABLE, ALLOWED_ORIGIN,
} = process.env;
const DAILY_LIMIT = Number(process.env.DAILY_LIMIT ?? 5);

const reply = (status, body) => response(status, body, ALLOWED_ORIGIN);

async function check(name, fn) {
  const started = Date.now();
  try {
    await fn();
    return { name, ok: true, ms: Date.now() - started };
  } catch (err) {
    return { name, ok: false, ms: Date.now() - started, error: err?.name ?? 'Error' };
  }
}

async function health() {
  const checks = await Promise.all([
    check('dynamodb:chat-log', () => ddb.send(new DescribeTableCommand({ TableName: CHAT_LOG_TABLE }))),
    check('dynamodb:usage', () => ddb.send(new DescribeTableCommand({ TableName: USAGE_TABLE }))),
    check('dynamodb:disclosure', () => ddb.send(new DescribeTableCommand({ TableName: DISCLOSURE_TABLE }))),
  ]);
  const ok = checks.every((c) => c.ok);
  return reply(ok ? 200 : 503, {
    status: ok ? 'ok' : 'degraded',
    service: 'dart-career-rag',
    stage: STAGE,
    region: process.env.AWS_REGION,
    modelId: MODEL_ID,
    dailyLimit: DAILY_LIMIT,
    time: new Date().toISOString(),
    checks,
  });
}

/** 사용자별 일일 질문 카운터를 원자적으로 1 증가시킨다. 한도 초과면 null. */
async function consumeDailyQuota(userId) {
  try {
    const out = await doc.send(new UpdateCommand({
      TableName: USAGE_TABLE,
      Key: { userId, day: todayKst() },
      UpdateExpression: 'ADD #c :one SET expiresAt = if_not_exists(expiresAt, :ttl)',
      ConditionExpression: 'attribute_not_exists(#c) OR #c < :limit',
      ExpressionAttributeNames: { '#c': 'count' },
      ExpressionAttributeValues: { ':one': 1, ':limit': DAILY_LIMIT, ':ttl': ttlAfterDays(2) },
      ReturnValues: 'UPDATED_NEW',
    }));
    return out.Attributes.count;
  } catch (err) {
    if (err?.name === 'ConditionalCheckFailedException') return null;
    throw err;
  }
}

async function chat(event) {
  const userId = userIdFrom(event);
  if (!userId) return reply(401, { error: '로그인이 필요합니다.' });
  const parsed = parseQuestion(event);
  if (parsed.error) return reply(400, { error: parsed.error });

  const used = await consumeDailyQuota(userId);
  if (used === null) {
    return reply(429, { error: `오늘 질문 한도(${DAILY_LIMIT}회)를 모두 사용했습니다. 내일 다시 이용해 주세요.` });
  }

  const started = Date.now();
  let answer;
  try {
    const out = await bedrock.send(new ConverseCommand({
      modelId: MODEL_ID,
      system: [{ text: SYSTEM_PROMPT }],
      messages: [{ role: 'user', content: [{ text: parsed.question }] }],
      inferenceConfig: { maxTokens: 300 },
    }));
    answer = extractText(out);
  } catch (err) {
    console.error('bedrock_error', { name: err?.name, message: err?.message });
    return reply(502, { error: explainBedrockError(err) });
  }
  const latencyMs = Date.now() - started;

  const item = buildLogItem({
    userId, ts: new Date().toISOString(), question: parsed.question, answer,
    sources: [], noEvidence: false, latencyMs, modelId: MODEL_ID,
  });
  await doc.send(new PutCommand({ TableName: CHAT_LOG_TABLE, Item: item }));

  return reply(200, {
    logId: item.ts, answer, sources: item.sources, noEvidence: item.noEvidence,
    modelId: MODEL_ID, latencyMs, usedToday: used, dailyLimit: DAILY_LIMIT,
  });
}

async function feedback(event) {
  const userId = userIdFrom(event);
  if (!userId) return reply(401, { error: '로그인이 필요합니다.' });
  const parsed = parseFeedback(event);
  if (parsed.error) return reply(400, { error: parsed.error });
  try {
    await doc.send(new UpdateCommand({
      TableName: CHAT_LOG_TABLE,
      Key: { userId, ts: parsed.logId },
      UpdateExpression: 'SET feedback = :r, feedbackAt = :t',
      ConditionExpression: 'attribute_exists(userId)',
      ExpressionAttributeValues: { ':r': parsed.rating, ':t': new Date().toISOString() },
    }));
  } catch (err) {
    if (err?.name === 'ConditionalCheckFailedException') return reply(404, { error: '해당 대화 기록이 없습니다.' });
    throw err;
  }
  return reply(200, { ok: true, logId: parsed.logId, rating: parsed.rating });
}

export async function handler(event) {
  const route = `${event?.httpMethod ?? ''} ${event?.resource ?? event?.path ?? ''}`;
  if (route === 'GET /health') return health();
  if (route === 'POST /chat') return chat(event);
  if (route === 'POST /feedback') return feedback(event);
  return reply(404, { error: `지원하지 않는 경로입니다: ${route}` });
}
