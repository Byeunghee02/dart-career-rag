import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUserPrompt, parseGenerated, toSources, SYSTEM_PROMPT, NO_EVIDENCE } from '../../src/qa/lib.mjs';

const hit = {
  id: 'r-1', corp_name: '삼성전자', report_nm: '사업보고서 (2025.12)', section: 'IX > 2. 직원 등 현황', type: 'table',
  url: 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=1', score: 3.2, snippet: '직원 수 …',
  text: '[삼성전자 사업보고서 (2025.12)] IX > 2. 직원 등 현황\n사업부문 | 직원 수\nDX | 40,000',
};

test('SYSTEM_PROMPT 에 근거 부족 표시와 출처 번호 규칙이 있다', () => {
  assert.ok(SYSTEM_PROMPT.includes(NO_EVIDENCE));
  assert.match(SYSTEM_PROMPT, /숫자만 대괄호/);
});

test('buildUserPrompt: 번호 붙은 출처, 머리줄 대신 기업·보고서·섹션 표기', () => {
  const p = buildUserPrompt('직원 수는?', [hit]);
  assert.match(p, /^질문: 직원 수는\?/);
  assert.match(p, /\[출처 1\] 삼성전자 사업보고서 \(2025\.12\) \/ IX > 2\. 직원 등 현황\n사업부문 \| 직원 수/);
  assert.ok(!p.includes('[삼성전자 사업보고서 (2025.12)] IX'));
});

test('parseGenerated: 앞머리의 [NO_EVIDENCE] 를 떼고 플래그로 바꾼다', () => {
  assert.deepEqual(parseGenerated(`${NO_EVIDENCE} 평균 연봉 정보가 없습니다.`), { noEvidence: true, answer: '평균 연봉 정보가 없습니다.' });
  assert.equal(parseGenerated(NO_EVIDENCE).noEvidence, true);
  assert.deepEqual(parseGenerated('직원은 40,000명입니다 [1].'), { noEvidence: false, answer: '직원은 40,000명입니다 [1].' });
});

test('toSources: 본문 전체 대신 발췌와 링크만', () => {
  const [s] = toSources([hit]);
  assert.equal(s.n, 1);
  assert.equal(s.url, hit.url);
  assert.equal(s.text, undefined);
});

import { normalizeAnswer } from '../../src/qa/lib.mjs';

test('normalizeAnswer: [출처 n] → [n], 마크다운 굵게 제거, 마침표 뒤 인용을 앞으로', () => {
  const raw = '전체 직원 수는 **128,881명**입니다. [출처 2] 평균 근속연수는 13.7년입니다 [출처 1][출처 2].';
  assert.equal(normalizeAnswer(raw), '전체 직원 수는 128,881명입니다 [2]. 평균 근속연수는 13.7년입니다 [1][2].');
});

import { systemPromptFor, maxTokensFor } from '../../src/qa/lib.mjs';

test('systemPromptFor: 모든 의도가 공통 규칙(근거만, 숫자 인용, [NO_EVIDENCE])을 가진다', () => {
  for (const intent of ['single', 'compare', 'interview', undefined]) {
    const p = systemPromptFor(intent);
    assert.ok(p.includes(NO_EVIDENCE), intent);
    assert.match(p, /숫자만 대괄호/);
  }
  assert.equal(systemPromptFor('single'), SYSTEM_PROMPT);
  assert.equal(systemPromptFor('unknown'), SYSTEM_PROMPT);
});

test('systemPromptFor: F2 비교는 파이프 표와 칸별 출처, F5 면접은 예상 질문 3~5개와 근거 줄', () => {
  const compare = systemPromptFor('compare');
  assert.match(compare, /\| 항목 \| 기업1 \| 기업2 \|/);
  assert.match(compare, /공시에서 찾지 못함/);
  assert.doesNotMatch(compare, /5문장 이내/);
  const interview = systemPromptFor('interview');
  assert.match(interview, /3~5개/);
  assert.match(interview, /근거: /);
  assert.ok(maxTokensFor('compare') > maxTokensFor('single'));
});

test('buildUserPrompt: 비교 질문은 표 열 순서용 비교 기업을 적고, 일반 질문은 적지 않는다', () => {
  const p = buildUserPrompt('비교해 줘', [hit], { intent: 'compare', companies: ['NAVER', '카카오'] });
  assert.match(p, /^질문: 비교해 줘\n비교 기업: NAVER, 카카오\n\n\[출처 1\]/);
  assert.ok(!buildUserPrompt('비교해 줘', [hit], { intent: 'single', companies: ['NAVER'] }).includes('비교 기업'));
});

test('normalizeAnswer: 비교 표와 면접 질문 형식을 망가뜨리지 않는다', () => {
  const table = '| 항목 | NAVER | 카카오 |\n|---|---|---|\n| 주력 사업 | 검색 [1] | 메신저 [5] |';
  assert.equal(normalizeAnswer(table), table);
  const qa = '1. 주력 사업은 무엇인가요?\n근거: 검색 광고가 매출의 절반입니다 [2].';
  assert.equal(normalizeAnswer(qa), qa);
});

import { findUnverifiedNumbers } from '../../src/qa/lib.mjs';

test('findUnverifiedNumbers: 근거에 없는 숫자(단위 변환 오류)만 골라낸다', () => {
  const hits = [{ text: '[삼성전자] 연구개발\n연구개발비용은 37조 7,548억원이며 정부보조금 14,423백만원 차감. 제57기 주당 1,668원, 매출 대비 11.3%' }];
  const answer = '정부보조금은 14억 4,230만원입니다 [1]. 연구개발비는 37조 7,548억원 [1], 비율 11.3% [1], 주당 1,668원(2025년) [1].';
  assert.deepEqual(findUnverifiedNumbers(answer, hits), ['4,230']);
});

test('SYSTEM_PROMPT: 단위 변환 금지·연도 표기 규칙', () => {
  assert.match(SYSTEM_PROMPT, /단위 변환을 하지 않습니다/);
  assert.match(SYSTEM_PROMPT, /연도·기수를 함께/);
});

test('normalizeAnswer: 마크다운 구분선(---)을 지우고 빈 줄을 하나로', () => {
  assert.equal(normalizeAnswer('안내\n\n---\n\n1. 질문?\n근거: 사실 [1].'), '안내\n\n1. 질문?\n근거: 사실 [1].');
  assert.equal(normalizeAnswer('| a | b |\n|---|---|\n| 1 | 2 |'), '| a | b |\n|---|---|\n| 1 | 2 |');
});
