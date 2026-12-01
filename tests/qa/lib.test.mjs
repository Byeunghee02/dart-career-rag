import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseQuestion, extractText, explainBedrockError, todayKst, response, MAX_QUESTION_LENGTH,
} from '../../src/qa/lib.mjs';

test('parseQuestion: 정상 질문', () => {
  assert.deepEqual(parseQuestion({ body: '{"question":"  카카오 매출은? "}' }), { question: '카카오 매출은?' });
});

test('parseQuestion: base64 본문', () => {
  const body = Buffer.from('{"question":"안녕"}').toString('base64');
  assert.deepEqual(parseQuestion({ body, isBase64Encoded: true }), { question: '안녕' });
});

test('parseQuestion: 잘못된 입력', () => {
  assert.ok(parseQuestion({ body: 'not json' }).error);
  assert.ok(parseQuestion({ body: '{}' }).error);
  assert.ok(parseQuestion({ body: JSON.stringify({ question: 'x'.repeat(MAX_QUESTION_LENGTH + 1) }) }).error);
});

test('extractText: Converse 응답에서 텍스트 결합', () => {
  const out = { output: { message: { content: [{ text: '연결' }, { text: ' 정상' }] } } };
  assert.equal(extractText(out), '연결 정상');
  assert.equal(extractText({}), '');
});

test('explainBedrockError: FTU 미제출 안내', () => {
  const err = { name: 'ResourceNotFoundException', message: 'Model use case details have not been submitted' };
  assert.match(explainBedrockError(err), /FTU/);
});

test('explainBedrockError: inference profile 필요 안내', () => {
  const err = { name: 'ValidationException', message: 'Retry your request with the ID or ARN of an inference profile' };
  assert.match(explainBedrockError(err), /global\.anthropic\.claude-sonnet-5/);
});

test('todayKst: UTC 15시 이후는 다음 날', () => {
  assert.equal(todayKst(new Date('2026-11-22T15:30:00Z')), '2026-11-23');
});

test('response: CORS 헤더 포함', () => {
  const r = response(200, { ok: true }, 'https://example.cloudfront.net');
  assert.equal(r.headers['Access-Control-Allow-Origin'], 'https://example.cloudfront.net');
  assert.equal(JSON.parse(r.body).ok, true);
});

import { parseFeedback, userIdFrom, buildLogItem } from '../../src/qa/lib.mjs';

test('parseFeedback: 정상/오류', () => {
  assert.deepEqual(
    parseFeedback({ body: '{"logId":"2026-11-22T08:30:00.123Z","rating":"up"}' }),
    { logId: '2026-11-22T08:30:00.123Z', rating: 'up' },
  );
  assert.ok(parseFeedback({ body: '{"logId":"x","rating":"up"}' }).error);
  assert.ok(parseFeedback({ body: '{"logId":"2026-11-22T08:30:00.123Z","rating":"meh"}' }).error);
});

test('userIdFrom: Cognito claims.sub', () => {
  assert.equal(userIdFrom({ requestContext: { authorizer: { claims: { sub: 'abc-123' } } } }), 'abc-123');
  assert.equal(userIdFrom({}), null);
});

test('buildLogItem: 기획서 로그 필드 포함', () => {
  const item = buildLogItem({
    userId: 'u', ts: '2026-11-22T00:00:00.000Z', question: 'q', answer: 'a', latencyMs: 10, modelId: 'm',
  });
  for (const k of ['question', 'sources', 'answer', 'latencyMs', 'noEvidence', 'feedback']) {
    assert.ok(k in item, k);
  }
  assert.equal(item.expiresAt, Math.floor(Date.parse('2026-11-22T00:00:00Z') / 1000) + 90 * 86400);
});

test('explainBedrockError: 계정 단위 제한(Error 002) 안내', () => {
  const err = Object.assign(new Error('Error 002: Access to Bedrock models is not allowed for this account'), { name: 'ValidationException' });
  assert.match(explainBedrockError(err), /Error 002/);
});
