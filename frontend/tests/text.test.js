import { describe, it, expect } from 'vitest';
import {
  splitCitations, extractExamples, noEvidenceLines, findCompany, buildQuestion, fmtDate, resultBadge, exampleQuestions,
} from '../src/lib/text.js';

const companies = [
  { corp_name: 'NAVER', report_nm: '사업보고서 (2025.12)', aliases: ['네이버', 'naver'] },
  { corp_name: '카카오', report_nm: '사업보고서 (2025.12)', aliases: ['카카오'] },
];

describe('splitCitations', () => {
  it('인용 번호를 분리한다', () => {
    expect(splitCitations('직원은 40,000명입니다 [1][2].')).toEqual([
      { text: '직원은 40,000명입니다 ' }, { cite: 1 }, { cite: 2 }, { text: '.' },
    ]);
  });
  it('인용이 없으면 문장 하나', () => {
    expect(splitCitations('결과')).toEqual([{ text: '결과' }]);
  });
});

describe('근거 부족 안내', () => {
  const msg = '제공된 공시 문서에서 근거를 찾지 못했습니다.\n질문에서 기업명을 찾지 못했습니다.\n검색할 수 있는 기업: NAVER\n이런 질문을 해 보세요: 「NAVER의 주요 사업은?」, 「NAVER 최근 6개월 주요 공시」';
  it('예시 질문 추출', () => {
    expect(extractExamples(msg)).toEqual(['NAVER의 주요 사업은?', 'NAVER 최근 6개월 주요 공시']);
  });
  it('예시 줄은 본문에서 뺀다', () => {
    expect(noEvidenceLines(msg)).toHaveLength(3);
  });
});

describe('기업 선택', () => {
  it('별칭으로 기업을 찾는다', () => {
    expect(findCompany('네이버 직원 수', companies).corp_name).toBe('NAVER');
    expect(findCompany('직원 수', companies)).toBeNull();
  });
  it('선택한 기업명이 질문에 없으면 앞에 붙인다', () => {
    expect(buildQuestion('직원 수는?', companies[1], companies)).toEqual({ question: '카카오 직원 수는?', scope: '카카오' });
    expect(buildQuestion('카카오 직원 수는?', companies[1], companies).scope).toBeNull();
    expect(buildQuestion('직원 수는?', null).question).toBe('직원 수는?');
  });
  it('질문에 다른 검색 가능 기업이 있으면 선택한 기업을 붙이지 않는다', () => {
    expect(buildQuestion('네이버 직원 수', companies[1], companies)).toEqual({ question: '네이버 직원 수', scope: null });
  });
});

describe('표시 형식', () => {
  it('날짜', () => expect(fmtDate('20260310')).toBe('2026-03-10'));
  it('배지', () => {
    expect(resultBadge({ noEvidence: true, sources: [] }).label).toBe('근거 부족');
    expect(resultBadge({ mode: 'bm25', sources: [1, 2] }).label).toBe('검색 결과 2건');
    expect(resultBadge({ mode: 'disclosure-list', sources: [1] }).label).toBe('공시 목록 1건');
  });
  it('예시 질문은 선택한 기업 기준', () => {
    expect(exampleQuestions({ corp_name: '카카오' })[0]).toBe('카카오의 주요 사업은?');
  });
});
