// 질의응답 Lambda
//  GET  /health   : DynamoDB 접근 권한과 공시 검색 색인 상태 점검 (인증 없음)
//  POST /chat     : Cognito 인증 → 일일 질문 수 확인 → 공시 검색 → (생성 켜짐) Claude 답변 → 대화 로그 저장
//  POST /feedback : Cognito 인증 → 대화 로그에 👍/👎 기록
//
// 검색은 S3 index/ 의 묶음 파일(parsed/ 의 chunk 파일과 같은 내용)로 만든 BM25 색인을 쓴다 (계정 Bedrock 제한으로 KB 대신).
// 답변 생성은 ENABLE_GENERATION=true 일 때 Bedrock Converse 로 하고, 꺼져 있거나 실패하면 검색 발췌와 출처만 돌려준다.
// /chat 한 건마다 운영 지표를 EMF 로그로 남긴다 (lib.mjs buildChatMetrics, 4주차).
import { DynamoDBClient, DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { S3Client, ListObjectsV2Command, GetObjectCommand } from '@aws-sdk/client-s3';
import { fromTemporaryCredentials } from '@aws-sdk/credential-providers';
import {
  response, parseQuestion, parseFeedback, userIdFrom, systemPromptFor, maxTokensFor, extractText, buildUserPrompt,
  parseGenerated, toSources, explainBedrockError, todayKst, ttlAfterDays, buildLogItem, buildChatMetrics, usageOf,
  findUnverifiedNumbers,
} from './lib.mjs';
import {
  buildIndex, search, retrievalAnswer, noEvidenceMessage, detectCompanies, detectRecentIntent, sinceDate,
  summarizeDisclosures,
} from './search.mjs';

const ddb = new DynamoDBClient({});
const doc = DynamoDBDocumentClient.from(ddb);
// BEDROCK_ROLE_ARN 이 있으면 다른 계정의 역할을 맡아(STS AssumeRole, 15분 임시 자격 증명) 그 계정의 Bedrock 을 호출한다.
const { BEDROCK_ROLE_ARN, BEDROCK_EXTERNAL_ID } = process.env;
const bedrock = new BedrockRuntimeClient(BEDROCK_ROLE_ARN ? {
  credentials: fromTemporaryCredentials({
    params: {
      RoleArn: BEDROCK_ROLE_ARN,
      RoleSessionName: 'dart-career-rag-qa',
      DurationSeconds: 900,
      ...(BEDROCK_EXTERNAL_ID ? { ExternalId: BEDROCK_EXTERNAL_ID } : {}),
    },
  }),
} : {});
const s3 = new S3Client({});

const {
  STAGE, MODEL_ID, CHAT_LOG_TABLE, USAGE_TABLE, DISCLOSURE_TABLE, ALLOWED_ORIGIN, DOCUMENT_BUCKET,
} = process.env;
const DAILY_LIMIT = Number(process.env.DAILY_LIMIT ?? 5);
const ENABLE_GENERATION = process.env.ENABLE_GENERATION === 'true';
const INDEX_PREFIX = 'index/';
const INDEX_TTL_MS = 10 * 60 * 1000;

const reply = (status, body) => response(status, body, ALLOWED_ORIGIN);

// ---------------------------------------------------------------- 검색 색인 (Lambda 실행 환경에 캐시)
let cached = null; // { index, etags, loadedAt }

async function listParsed() {
  const objects = [];
  let token;
  do {
    const out = await s3.send(new ListObjectsV2Command({ Bucket: DOCUMENT_BUCKET, Prefix: INDEX_PREFIX, ContinuationToken: token }));
    for (const o of out.Contents ?? []) if (o.Key.endsWith('.jsonl')) objects.push({ key: o.Key, etag: o.ETag });
    token = out.IsTruncated ? out.NextContinuationToken : undefined;
  } while (token);
  return objects;
}

async function loadIndex() {
  if (cached && Date.now() - cached.loadedAt < INDEX_TTL_MS) return cached.index;
  const objects = await listParsed();
  const etags = objects.map((o) => `${o.key}:${o.etag}`).sort().join('|');
  if (cached && cached.etags === etags) {
    cached.loadedAt = Date.now();
    return cached.index;
  }
  const started = Date.now();
  const files = await Promise.all(objects.map(async (o) => {
    const out = await s3.send(new GetObjectCommand({ Bucket: DOCUMENT_BUCKET, Key: o.key }));
    return out.Body.transformToString('utf-8');
  }));
  const chunks = files.flatMap((f) => f.split('\n').filter(Boolean).map((line) => JSON.parse(line)));
  const index = buildIndex(chunks);
  console.log('index_loaded', { files: objects.length, chunks: chunks.length, terms: index.postings.size, ms: Date.now() - started });
  cached = { index, etags, loadedAt: Date.now() };
  return index;
}

const loadedNames = (index) => [...index.companies.values()].map((c) => c.corp_name);

// ---------------------------------------------------------------- /health
async function check(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    return { name, ok: true, ms: Date.now() - started, ...(detail && typeof detail === 'object' && !detail.$metadata ? { detail } : {}) };
  } catch (err) {
    return { name, ok: false, ms: Date.now() - started, error: err?.name ?? 'Error' };
  }
}

async function health() {
  const checks = await Promise.all([
    check('dynamodb:chat-log', () => ddb.send(new DescribeTableCommand({ TableName: CHAT_LOG_TABLE }))),
    check('dynamodb:usage', () => ddb.send(new DescribeTableCommand({ TableName: USAGE_TABLE }))),
    check('dynamodb:disclosure', () => ddb.send(new DescribeTableCommand({ TableName: DISCLOSURE_TABLE }))),
    check('s3:search-index', async () => {
      const index = await loadIndex();
      return { chunks: index.chunks.length, companies: [...index.companies.values()].map(({ corp_code, ...c }) => c) };
    }),
  ]);
  const ok = checks.every((c) => c.ok);
  return reply(ok ? 200 : 503, {
    status: ok ? 'ok' : 'degraded',
    service: 'dart-career-rag',
    stage: STAGE,
    region: process.env.AWS_REGION,
    modelId: MODEL_ID,
    generation: ENABLE_GENERATION,
    bedrockAccount: BEDROCK_ROLE_ARN ? BEDROCK_ROLE_ARN.split(':')[4] : 'self',
    dailyLimit: DAILY_LIMIT,
    time: new Date().toISOString(),
    checks,
  });
}

// ---------------------------------------------------------------- /chat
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

/** intent: search() 의 의도(single·compare·interview) — 의도별로 답변 형식(F2 비교 표, F5 예상 질문)을 바꾼다. */
async function generate(question, { hits, intent, companies }) {
  const started = Date.now();
  const out = await bedrock.send(new ConverseCommand({
    modelId: MODEL_ID,
    system: [{ text: systemPromptFor(intent) }],
    messages: [{ role: 'user', content: [{ text: buildUserPrompt(question, hits, { intent, companies }) }] }],
    inferenceConfig: { maxTokens: maxTokensFor(intent), temperature: 0 },
  }));
  return { ...parseGenerated(extractText(out)), ms: Date.now() - started, ...usageOf(out) };
}

/** F4 최근 이슈: 공시 목록 테이블을 접수일 범위로 조회한다 (vector/키워드 검색을 쓰지 않음). */
async function recentDisclosures(index, question, recent) {
  const { companies } = detectCompanies(question);
  const loaded = companies.map((c) => index.companies.get(c.stock)).filter(Boolean);
  if (!loaded.length) return null; // 기업이 없거나 미적재면 일반 경로의 안내 문구를 쓴다
  const corp = loaded[0];
  const items = [];
  let ExclusiveStartKey;
  do {
    const out = await doc.send(new QueryCommand({
      TableName: DISCLOSURE_TABLE,
      KeyConditionExpression: 'corp_code = :c AND rcept_key >= :from',
      ExpressionAttributeValues: { ':c': corp.corp_code, ':from': sinceDate(recent.months) },
      ScanIndexForward: false,
      ExclusiveStartKey,
    }));
    items.push(...(out.Items ?? []));
    ExclusiveStartKey = out.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  const summary = summarizeDisclosures(corp.corp_name, recent.months, items);
  return {
    answer: summary.total ? summary.answer
      : `${summary.answer}\n${noEvidenceMessage('no_disclosure', { loadedNames: loadedNames(index) })}`,
    sources: summary.sources,
    noEvidence: summary.total === 0,
    reason: summary.total === 0 ? 'no_disclosure' : null,
    intent: 'recent',
    companies: [corp.corp_name],
    logPaths: summary.sources.map((x) => `dynamodb://${DISCLOSURE_TABLE}/${corp.corp_code}#${x.id}`),
  };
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
  const index = await loadIndex();
  const recent = detectRecentIntent(parsed.question);
  if (recent) {
    const r = await recentDisclosures(index, parsed.question, recent);
    if (r) return finish({ userId, question: parsed.question, used, started, mode: 'disclosure-list', ...r });
  }
  const result = search(index, parsed.question);
  const retrievalMs = Date.now() - started;

  let answer = retrievalAnswer(result, loadedNames(index));
  let { noEvidence } = result;
  let mode = 'bm25';
  let generationError = null;
  let generation = null;
  if (ENABLE_GENERATION && !noEvidence) {
    try {
      const gen = await generate(parsed.question, result);
      generation = { ms: gen.ms, inputTokens: gen.inputTokens, outputTokens: gen.outputTokens };
      // 답변 숫자 중 근거 원문에 그대로 없는 것 (단위 변환·다른 연도 값 혼용 경고용, 4주차)
      if (!gen.noEvidence) generation.unverifiedNumbers = findUnverifiedNumbers(gen.answer, result.hits);
      noEvidence = gen.noEvidence;
      // 모델이 [NO_EVIDENCE] 를 낸 경우에도 같은 안내를 돌려준다 (기획서 예외 처리)
      answer = noEvidence ? noEvidenceMessage('low_match', { loadedNames: loadedNames(index) }) : gen.answer;
      mode = 'generation';
    } catch (err) {
      console.error('bedrock_error', { name: err?.name, message: err?.message });
      generationError = explainBedrockError(err);
    }
  }
  return finish({
    userId, question: parsed.question, used, started, retrievalMs, mode, generationError, generation, answer, noEvidence,
    sources: noEvidence ? [] : toSources(result.hits),
    reason: result.reason,
    intent: result.intent,
    companies: result.companies,
    // 기획서 로그 필드 '근거 파일 경로'
    // chunk id 가 parsed/ 아래 chunk 파일의 S3 경로다 (기획서 5장: 정답 근거 ID)
    logPaths: noEvidence ? [] : result.hits.map((h) => `s3://${DOCUMENT_BUCKET}/${h.id}`),
  });
}

/** 대화 로그를 저장하고 응답을 만든다. */
async function finish({
  userId, question, used, started, retrievalMs, mode, generationError = null, generation = null, answer, noEvidence, sources,
  reason, intent, companies, logPaths,
}) {
  const latencyMs = Date.now() - started;
  const item = buildLogItem({
    userId, ts: new Date().toISOString(), question, answer, sources: logPaths,
    noEvidence, latencyMs, modelId: mode === 'generation' ? MODEL_ID : mode,
  });
  item.reason = reason;
  item.intent = intent;
  if (generation) item.generation = generation; // 생성 시간·token (4주차 운영 분석용)
  item.companies = companies;
  await doc.send(new PutCommand({ TableName: CHAT_LOG_TABLE, Item: item }));

  // 운영 지표 (EMF) — CloudWatch 대시보드·Logs Insights 에서 본다
  console.log(JSON.stringify(buildChatMetrics({
    stage: STAGE, intent, mode, reason, noEvidence, latencyMs, retrievalMs, generation,
    generationError: Boolean(generationError), sources: sources.length, companies,
    unverifiedNumbers: generation?.unverifiedNumbers?.length ?? 0,
  })));
  return reply(200, {
    logId: item.ts,
    answer,
    sources,
    noEvidence,
    reason,
    intent,
    companies,
    mode,
    generationError,
    unverifiedNumbers: generation?.unverifiedNumbers ?? [],
    retrievalMs: retrievalMs ?? latencyMs,
    latencyMs,
    usedToday: used,
    dailyLimit: DAILY_LIMIT,
  });
}

// ---------------------------------------------------------------- /feedback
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
