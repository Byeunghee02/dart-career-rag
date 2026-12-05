import test from 'node:test';
import assert from 'node:assert/strict';
import {
  tokenize, detectCompanies, buildIndex, search, snippet, retrievalAnswer, TOP_K, TOP_K_PER_COMPANY,
} from '../../src/qa/search.mjs';

const mk = (stock, corp, section, body, type = 'text') => ({
  id: `${stock}-${section}-${body.length}`,
  stock_code: stock,
  corp_name: corp,
  report_nm: '사업보고서 (2025.12)',
  rcept_no: '20260310000001',
  section,
  type,
  url: 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20260310000001',
  text: `[${corp} 사업보고서 (2025.12)] ${section}\n${body}`,
});

const CHUNKS = [
  mk('005930', '삼성전자', 'II. 사업의 내용 > 1. 사업의 개요', '당사는 DX 부문과 DS 부문으로 구성되며 TV, 스마트폰, 메모리 반도체를 생산합니다.'),
  mk('005930', '삼성전자', 'II. 사업의 내용 > 6. 주요계약 및 연구개발활동', '연구개발비용은 매출액 대비 11.6% 수준이며 차세대 메모리 연구를 진행합니다.'),
  mk('005930', '삼성전자', 'IX. 임원 및 직원 등에 관한 사항 > 2. 직원 등 현황',
    '사업부문 | 성별 | 직원 수 | 평균 근속연수\nDX | 남 | 40,000 | 15.1\n합 계 | - | 125,000 | 13.0', 'table'),
  mk('000660', 'SK하이닉스', 'II. 사업의 내용 > 1. 사업의 개요', '당사는 DRAM 과 NAND 플래시 등 메모리 반도체를 생산·판매합니다. HBM 수요가 증가했습니다.'),
  mk('000660', 'SK하이닉스', 'IX. 임원 및 직원 등에 관한 사항 > 2. 직원 등 현황',
    '사업부문 | 직원 수 | 평균 근속연수\n반도체 | 33,000 | 12.5', 'table'),
  mk('035420', 'NAVER', 'II. 사업의 내용 > 1. 사업의 개요', '검색 플랫폼, 커머스, 핀테크, 콘텐츠, 클라우드 사업을 영위합니다.'),
];
const index = buildIndex(CHUNKS);

test('tokenize: 한글 1·2-gram, 영문·숫자 단어, 쉼표 제거', () => {
  const ts = tokenize('직원 40,000명 HBM').map((x) => x.t);
  assert.ok(ts.includes('직원'));
  assert.ok(ts.includes('직'));
  assert.ok(ts.includes('40000'));
  assert.ok(ts.includes('hbm'));
});

test('tokenize(query): 질문 상투어와 조사를 뺀다', () => {
  const ts = tokenize('직원 수를 알려줘', { forQuery: true }).map((x) => x.t);
  assert.ok(ts.includes('직원'));
  assert.ok(!ts.includes('알려'));
  assert.ok(!ts.includes('를'));
});

test('detectCompanies: 긴 이름 우선, 질문 순서 유지, 영문 약어 경계', () => {
  assert.deepEqual(detectCompanies('카카오뱅크와 카카오 비교').companies.map((c) => c.name), ['카카오뱅크', '카카오']);
  assert.deepEqual(detectCompanies('SK하이닉스 직원').companies.map((c) => c.name), ['SK하이닉스']);
  assert.deepEqual(detectCompanies('kt와 skt').companies.map((c) => c.name), ['KT', 'SK텔레콤']);
  assert.deepEqual(detectCompanies('network 회사').companies, []);
});

test('search: 단일 기업 질문은 해당 기업 chunk 만, 관련 섹션이 1위', () => {
  const r = search(index, '삼성전자 직원 수와 평균 근속연수는?');
  assert.equal(r.intent, 'single');
  assert.equal(r.noEvidence, false);
  assert.ok(r.hits.length <= TOP_K);
  assert.ok(r.hits.every((h) => h.stock_code === '005930'));
  assert.match(r.hits[0].section, /직원 등 현황/);
});

test('search: 연구개발 질문', () => {
  const r = search(index, '삼성전자 연구개발비용 비중');
  assert.match(r.hits[0].section, /연구개발/);
});

test('search: 비교 질문은 기업별로 나눠 검색한다', () => {
  const r = search(index, '삼성전자와 SK하이닉스 직원 수 비교');
  assert.equal(r.intent, 'compare');
  assert.deepEqual(r.companies, ['삼성전자', 'SK하이닉스']);
  const per = (s) => r.hits.filter((h) => h.stock_code === s).length;
  assert.ok(per('005930') >= 1 && per('005930') <= TOP_K_PER_COMPANY);
  assert.ok(per('000660') >= 1 && per('000660') <= TOP_K_PER_COMPANY);
});

test('search: 기업명이 없으면 근거 부족(no_company)', () => {
  const r = search(index, '직원 수 알려줘');
  assert.equal(r.noEvidence, true);
  assert.equal(r.reason, 'no_company');
});

test('search: 적재 안 된 기업은 not_loaded', () => {
  const r = search(index, '크래프톤 직원 수');
  assert.equal(r.reason, 'not_loaded');
  assert.deepEqual(r.notLoaded, ['크래프톤']);
});

test('search: 공시에 없는 내용은 low_match', () => {
  const r = search(index, '네이버 사내 식당 메뉴와 복지포인트 금액');
  assert.equal(r.noEvidence, true);
  assert.equal(r.reason, 'low_match');
  assert.equal(r.hits.length, 0);
});

test('search: 기업명만 있으면 사업 개요를 찾는다', () => {
  const r = search(index, 'NAVER 알려줘');
  assert.equal(r.noEvidence, false);
  assert.match(r.hits[0].section, /사업의 개요/);
});

test('snippet: 머리줄을 빼고 핵심어가 많은 구간을 고른다', () => {
  const text = `[라벨] 섹션\n${'가'.repeat(500)} 직원 수 현황 ${'나'.repeat(500)}`;
  const s = snippet(text, new Set(['직원', '현황']), 100);
  assert.ok(s.includes('직원'));
  assert.ok(!s.includes('[라벨]'));
});

test('retrievalAnswer: 근거 부족은 기획서 문구 + 이유 + 수집 기업 목록 + 질문 예시', () => {
  const m1 = retrievalAnswer({ noEvidence: true, reason: 'no_company', notLoaded: [], hits: [] }, ['삼성전자', 'NAVER']);
  assert.match(m1, /^제공된 공시 문서에서 근거를 찾지 못했습니다\./);
  assert.match(m1, /기업명을 찾지 못했습니다/);
  assert.match(m1, /검색할 수 있는 기업: 삼성전자, NAVER/);
  assert.match(m1, /이런 질문을 해 보세요: 「삼성전자 직원 수/);
  const m2 = retrievalAnswer({ noEvidence: true, reason: 'not_loaded', notLoaded: ['KT'], hits: [] }, ['삼성전자']);
  assert.match(m2, /KT의 공시는 아직 수집하지 않았습니다/);
  const ok = search(index, '삼성전자 직원 수');
  assert.match(retrievalAnswer(ok, ['삼성전자']), /곳을 찾았습니다/);
});

import { detectRecentIntent, sinceDate, summarizeDisclosures } from '../../src/qa/search.mjs';

test('detectRecentIntent: 기간 파싱과 기본 12개월', () => {
  assert.deepEqual(detectRecentIntent('삼성전자 최근 6개월 주요 공시'), { months: 6 });
  assert.deepEqual(detectRecentIntent('카카오 최근 이슈 알려줘'), { months: 12 });
  assert.deepEqual(detectRecentIntent('네이버 최근 1년 공시 목록'), { months: 12 });
  assert.equal(detectRecentIntent('삼성전자 직원 수'), null);
});

test('sinceDate: KST 기준 N개월 전', () => {
  assert.equal(sinceDate(6, new Date('2026-12-01T03:00:00Z')), '20260601');
});

test('summarizeDisclosures: 지분 변동 신고 제외, 최신순, 정정 표시', () => {
  const items = [
    { rcept_key: '20261113#1', rcept_no: '1', rcept_dt: '20261113', report_nm: '임원ㆍ주요주주특정증권등소유상황보고서', url: 'u1' },
    { rcept_key: '20261116#2', rcept_no: '2', rcept_dt: '20261116', report_nm: '분기보고서 (2026.09)', url: 'u2', flr_nm: '삼성전자' },
    { rcept_key: '20260320#3', rcept_no: '3', rcept_dt: '20260320', report_nm: '[기재정정]사업보고서 (2025.12)', url: 'u3', is_correction: true },
  ];
  const r = summarizeDisclosures('삼성전자', 12, items);
  assert.equal(r.total, 2);
  assert.equal(r.excluded, 1);
  assert.deepEqual(r.sources.map((s) => s.id), ['2', '3']);
  assert.match(r.sources[1].snippet, /정정 공시/);
  assert.match(r.answer, /최근 12개월 공시는 2건/);
});

test('search: F5 면접 질문은 사업 개요 근거를 찾는다 (생성 전 단계)', () => {
  const r = search(index, '삼성전자 면접 예상 질문 만들어 줘');
  assert.equal(r.intent, 'interview');
  assert.equal(r.noEvidence, false);
  assert.match(retrievalAnswer(r, ['삼성전자']), /면접 예상 질문은 생성 모델이/);
});

test('search: 범위 밖 질문(합격 확률)은 근거 부족', () => {
  const r = search(index, '삼성전자 합격 확률은?');
  assert.equal(r.noEvidence, true);
});

import { INTERVIEW_PER_SECTION } from '../../src/qa/search.mjs';

test('search: 질문 표현을 섹션명으로 확장해 사업의 개요를 찾는다 (주요 사업 → 사업의 개요)', () => {
  const r = search(index, '네이버의 주요 사업은?');
  assert.equal(r.noEvidence, false);
  assert.match(r.hits[0].section, /사업의 개요/);
});

test('search: 같은 본문 chunk 는 한 번만, 면접 질문은 섹션당 최대 2개', () => {
  const dup = mk('005930', '삼성전자', 'II. 사업의 내용 > 1. 사업의 개요', '당사는 DX 부문과 DS 부문으로 구성되며 TV, 스마트폰, 메모리 반도체를 생산합니다.');
  const rnd = (i) => mk('005930', '삼성전자', 'II. 사업의 내용 > 6. 주요계약 및 연구개발활동', `연구개발 과제 ${i} 차세대 제품 연구개발 경쟁력`);
  const idx = buildIndex([...CHUNKS, { ...dup, id: 'dup' }, ...[1, 2, 3, 4].map((i) => ({ ...rnd(i), id: `rd${i}` }))]);
  const r = search(idx, '삼성전자 사업의 개요');
  const bodies = r.hits.map((h) => h.text.split('\n').slice(1).join('\n'));
  assert.equal(new Set(bodies).size, bodies.length);
  const iv = search(idx, '삼성전자 면접 예상 질문');
  const per = new Map();
  for (const h of iv.hits) per.set(h.section, (per.get(h.section) ?? 0) + 1);
  assert.ok([...per.values()].every((n) => n <= INTERVIEW_PER_SECTION));
});

test('search(4주차): 동의어 질문("연봉")은 확장어로 근거를 인정한다', () => {
  const r = search(index, '삼성전자 연봉');
  assert.equal(r.noEvidence, false);
  assert.match(r.hits[0].section, /직원 등 현황/);
});

test('tokenize(4주차): 동사("만들어")는 질문 핵심어에서 빠진다', () => {
  const ts = tokenize('어떤 제품을 만들어', { forQuery: true }).filter((x) => x.core).map((x) => x.t);
  assert.ok(ts.includes('제품'));
  assert.ok(!ts.includes('만들') && !ts.includes('들어'));
});

test('search(4주차): 인력 질문은 주요정보 chunk 에 가점, 제목·주석만 있는 짧은 chunk 는 감점', () => {
  const caption = { ...mk('005930', '삼성전자', 'IX. 임원 및 직원 등에 관한 사항 > 2. 직원 등 현황', '※ 직원 수는 기준일 현재 기준', 'table'), id: 'cap' };
  const key = {
    ...mk('005930', '삼성전자', '정기보고서 주요정보 > 직원 현황',
      'DX 남: 정규직 37,787명, 합계 38,119명, 평균 근속연수 17.4 / DX 여: 정규직 12,588명, 합계 12,698명, 평균 근속연수 14.4 / DS 남: 합계 56,154명', 'keyinfo'),
    id: 'key',
  };
  const idx = buildIndex([...CHUNKS, caption, key]);
  const r = search(idx, '삼성전자 직원 수');
  const ids = r.hits.map((h) => h.id);
  assert.equal(ids[0], 'key');
  assert.ok(!ids.includes('cap') || ids.indexOf('cap') > ids.indexOf('key'));
});

test('search(4주차): 범위 밖 질문은 계속 근거 부족', () => {
  for (const q of ['삼성전자 합격 확률은?', '네이버 사내 식당 메뉴와 복지포인트 금액']) {
    assert.equal(search(index, q).noEvidence, true, q);
  }
});
