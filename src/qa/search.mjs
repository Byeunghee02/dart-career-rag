// 공시 chunk 키워드 검색 (BM25). AWS SDK 의존 없음 — tests/qa 에서 단위 테스트한다.
//
// 3주차 MVP 의 검색 단계다. 기획서의 Knowledge Bases(Titan 임베딩 + S3 Vectors) 검색은
// 계정의 Bedrock 제한(Error 002)이 풀린 뒤 같은 인터페이스(search → hits)로 교체한다.
//
// 한국어 형태소 분석기 없이 동작하도록 한글은 글자 1-gram + 2-gram, 영문·숫자는 단어 단위로 자른다.
import { COMPANIES } from './companies.mjs';

export const K1 = 1.2;
export const B = 0.75;
export const TOP_K = 5; // 기획서: 단일 기업 질문 top-k 5
export const TOP_K_PER_COMPANY = 4; // 기획서: 비교 질문은 기업별 4개씩
export const MIN_COVERAGE = 0.4; // 1위 chunk 가 질문 핵심어(2-gram)를 이 비율 미만으로 담으면 근거 부족
export const MIN_RELATIVE_SCORE = 0.3; // 1위 점수의 30% 미만인 chunk 는 출처에서 뺀다
const UNIGRAM_WEIGHT = 0.3;
// 3주차 검색 품질 개선 (docs/search-quality.md)
export const SECTION_BOOST = 1.0; // 섹션 경로에 질문 핵심어가 있으면 점수를 최대 (1 + 이 값) 배
export const MIN_LEN_RATIO = 0.5; // 길이 보정 하한: 평균 길이의 50% 보다 짧은 chunk 도 50% 로 계산
const EXPANSION_WEIGHT = 0.6; // 질문 표현 → 섹션명 확장어의 가중치 (원래 질문 단어는 1)
// 질문에 자주 나오는 표현 → 사업보고서 섹션·표 제목에 쓰이는 표현
const EXPANSIONS = [
  [/주요\s*사업|주력\s*사업|핵심\s*사업|사업\s*구조|무슨\s*사업|뭐\s*하는/, '사업의 개요 주요 제품 서비스'],
  [/제품|서비스/, '주요 제품 및 서비스'],
  [/연봉|급여|월급|임금/, '1인 평균 급여액 직원 현황'],
  [/직원|인원|임직원|인력/, '직원 현황 직원 수'],
  [/근속/, '평균 근속연수 직원 현황'],
  [/매출/, '매출 실적 매출액'],
  [/연구\s*개발|r&d/i, '연구개발 활동 실적'],
  [/배당/, '배당에 관한 사항'],
  // 4주차 운영 점검에서 놓친 표현 ("크래프톤의 주력 게임은?")
  [/주력|대표|간판|핵심/, '주요 제품 및 서비스 사업의 개요'],
  [/게임|브랜드|플랫폼/, '주요 제품 및 서비스'],
];
// 4주차: 인력·급여·배당 질문은 정기보고서 주요정보(API 값을 문장으로 바꾼 chunk)가 가장 정확한 근거다
const KEYINFO_RE = /직원|인원|임직원|인력|근속|급여|연봉|월급|임금|배당/;
export const KEYINFO_BOOST = 2.0;
// 4주차: "※ 인원수는 2025.12.31 기준" 처럼 표 제목·주석만 있는 짧은 chunk 는 숫자가 없어 근거로 쓸 수 없다
export const SHORT_BODY_CHARS = 60;
export const SHORT_BODY_FACTOR = 0.4;
const DEFAULT_QUERY = '사업의 개요 주요 제품 서비스 매출';
// F5 면접 대비: 생성 모델이 질문을 만들 근거로 사업 개요·주요 제품·연구개발 문단을 찾는다.
const INTERVIEW_RE = /면접|예상\s*질문/;
const INTERVIEW_QUERY = '사업의 개요 주요 제품 서비스 연구개발 경쟁';
export const INTERVIEW_PER_SECTION = 2;

const STOP_PHRASES = [
  '알려줘', '알려주세요', '알려', '뭐야', '뭔가요', '무엇', '무엇인가요', '어떻게', '어떤', '어때', '있나요', '있어',
  '인가요', '해줘', '해주세요', '설명해', '설명', '궁금', '대해', '대해서', '대한', '관련', '말해', '정리', '요약',
  '비교해', '비교', '하나요', '입니까', '인지', '얼마', '얼마나', '몇', '좀',
  // 4주차: 동사·어미가 핵심어로 들어가 근거 판정을 낮추던 표현 ("어떤 제품을 만들어?")
  '만들어', '만드는', '만들', '싶어', '싶은', '되나요', '되는', '하는', '해요', '주세요', '있는', '뭘', '누가',
];

const TOKEN_RE = /[가-힣]+|[a-z0-9]+(?:[.,][0-9]+)*/g;

/** 검색용 토큰: [{ t: 토큰, w: 가중치, core: 핵심어 여부 }] (중복 포함) */
export function tokenize(text, { forQuery = false } = {}) {
  const out = [];
  const lower = String(text).toLowerCase();
  for (const m of lower.matchAll(TOKEN_RE)) {
    const run = m[0];
    if (/^[가-힣]/.test(run)) {
      for (let i = 0; i < run.length; i += 1) {
        out.push({ t: run[i], w: UNIGRAM_WEIGHT, core: false });
        if (i + 1 < run.length) out.push({ t: run.slice(i, i + 2), w: 1, core: true });
      }
    } else {
      out.push({ t: run.replace(/,/g, ''), w: 1, core: true });
    }
  }
  if (!forQuery) return out;
  return out.filter((x) => !STOP_TERMS.has(x.t));
}

const STOP_TERMS = new Set();
for (const p of STOP_PHRASES) {
  for (const x of tokenize(p)) if (x.core) STOP_TERMS.add(x.t);
}
// 조사·어미로 자주 쓰이는 한 글자
for (const c of '은는이가을를의에도와과로요나죠까') STOP_TERMS.add(c);

/** 질문에서 기업을 찾는다. 긴 표기부터 맞춰 '카카오뱅크'가 '카카오'로 잡히지 않게 한다. */
export function detectCompanies(question, companies = COMPANIES) {
  let rest = ` ${String(question).toLowerCase()} `;
  const pairs = companies
    .flatMap((c) => c.aliases.map((a) => ({ c, a: a.toLowerCase() })))
    .sort((x, y) => y.a.length - x.a.length);
  const found = [];
  for (const { c, a } of pairs) {
    // 영문 약어(kt, skt 등)는 단어 경계가 있을 때만 인정
    const re = /^[a-z0-9 +]+$/.test(a)
      ? new RegExp(`(^|[^a-z0-9])${a.replace(/[+]/g, '\\+')}(?=[^a-z0-9]|$)`)
      : new RegExp(a);
    let m = rest.match(re);
    if (!m) continue;
    const first = m.index + (m[1] ? m[1].length : 0);
    if (!found.some((f) => f.stock === c.stock)) found.push({ ...c, at: first });
    while (m) {
      const at = m.index + (m[1] ? m[1].length : 0);
      rest = `${rest.slice(0, at)}${' '.repeat(a.length)}${rest.slice(at + a.length)}`;
      m = rest.match(re);
    }
  }
  found.sort((x, y) => x.at - y.at);
  return { companies: found.map(({ at, ...c }) => c), rest: rest.trim() };
}

/** chunk 배열로 역색인을 만든다. chunk: { id, stock_code, corp_name, report_nm, section, type, text, url, ... } */
export function buildIndex(chunks) {
  const postings = new Map(); // term -> { docs: number[], tfs: number[] }
  const lengths = new Float64Array(chunks.length);
  // 섹션 경로의 2-gram (섹션 가점용). "임원 및 직원 등에 관한 사항" 처럼 흔한 단어도 들어가지만 가점은 idf 로 가중한다.
  const sectionTerms = chunks.map((c) => new Set(tokenize(c.section ?? '').filter((x) => x.core).map((x) => x.t)));
  chunks.forEach((chunk, d) => {
    const tf = new Map();
    let len = 0;
    for (const { t, w } of tokenize(chunk.text)) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
      len += w;
    }
    lengths[d] = len;
    for (const [t, n] of tf) {
      let p = postings.get(t);
      if (!p) postings.set(t, (p = { docs: [], tfs: [] }));
      p.docs.push(d);
      p.tfs.push(n);
    }
  });
  const avgdl = chunks.length ? lengths.reduce((a, b) => a + b, 0) / chunks.length : 1;
  const companies = new Map();
  for (const c of chunks) {
    if (!companies.has(c.stock_code)) {
      companies.set(c.stock_code, {
        stock: c.stock_code, corp_code: c.corp_code, corp_name: c.corp_name, report_nm: c.report_nm, chunks: 0,
        aliases: COMPANIES.find((x) => x.stock === c.stock_code)?.aliases ?? [],
      });
    }
    companies.get(c.stock_code).chunks += 1;
  }
  const bodyLengths = chunks.map((c) => bodyOf(c.text ?? '').length);
  return { chunks, postings, lengths, avgdl, companies, sectionTerms, bodyLengths };
}

function tfOf(posting, d) {
  let lo = 0;
  let hi = posting.docs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = posting.docs[mid];
    if (v === d) return posting.tfs[mid];
    if (v < d) lo = mid + 1;
    else hi = mid - 1;
  }
  return 0;
}

/** 질문 표현에 맞는 섹션명 확장어 (중복 제거) */
export function expandQuery(text) {
  return [...new Set(EXPANSIONS.filter(([re]) => re.test(text)).map(([, add]) => add))].join(' ');
}

/** weights: 검색 가중치, core: 근거 판정(coverage)용 원래 질문 핵심어, boost: 섹션 가점용(원래 + 확장)
 *  expand=false 는 서비스가 정한 고정 질의(면접·기업 개요)용: 조사 제거·확장 없이 그대로 쓴다. */
// 질문 단어 끝의 조사를 뗀다 ("사업은" → "사업"). 떼지 않으면 "업은" 같은 2-gram 이 핵심어가 되어 근거 판정이 낮아진다.
const JOSA_RE = /([가-힣]{2,}?)(으로|에서|이란|이랑|은|는|이|가|을|를|의|에|도|와|과|로|란|랑)(?=[\s?!.,]|$)/g;
export function stripJosa(text) {
  return String(text).replace(JOSA_RE, '$1');
}

function queryTerms(text, { expand = true } = {}) {
  const weights = new Map();
  const core = new Set();
  for (const { t, w, core: isCore } of tokenize(expand ? stripJosa(text) : text, { forQuery: true })) {
    weights.set(t, Math.max(weights.get(t) ?? 0, w));
    if (isCore) core.add(t);
  }
  const boost = new Set(core);
  const expanded = new Set(); // 확장어 핵심어: 근거 판정에서 동의어로 인정한다 (연봉 → 1인 평균 급여액)
  const extra = expand ? expandQuery(text) : '';
  for (const { t, w, core: isCore } of tokenize(extra, { forQuery: true })) {
    weights.set(t, Math.max(weights.get(t) ?? 0, w * EXPANSION_WEIGHT));
    if (isCore) {
      boost.add(t);
      if (!core.has(t)) expanded.add(t);
    }
  }
  return { weights, core, boost, expanded, keyinfo: expand && KEYINFO_RE.test(text) };
}

const bodyOf = (text) => (text.includes('\n') ? text.slice(text.indexOf('\n') + 1) : text).trim();

function idfOf(index, t) {
  const p = index.postings.get(t);
  const n = p ? p.docs.length : 0;
  return Math.log(1 + (index.chunks.length - n + 0.5) / (n + 0.5));
}

/** perSection: 같은 섹션에서 최대 몇 개까지 고를지 (면접 질문처럼 여러 주제가 필요할 때) */
function rank(index, terms, allowed, k, { perSection = Infinity } = {}) {
  const { chunks, postings, lengths, avgdl, sectionTerms } = index;
  const N = chunks.length;
  const minLen = avgdl * MIN_LEN_RATIO;
  const scores = new Float64Array(N);
  for (const [t, w] of terms.weights) {
    const p = postings.get(t);
    if (!p) continue;
    const idf = idfOf(index, t);
    for (let i = 0; i < p.docs.length; i += 1) {
      const d = p.docs[i];
      if (allowed && !allowed.has(chunks[d].stock_code)) continue;
      const tf = p.tfs[i];
      // 소제목만 모인 짧은 chunk 가 길이 보정으로 과하게 올라가지 않도록 길이 하한을 둔다
      const len = Math.max(lengths[d], minLen);
      scores[d] += w * idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * len) / avgdl)));
    }
  }
  // 섹션 가점: 섹션 경로에 들어 있는 질문 핵심어(확장어 포함)의 idf 비율만큼
  const boostTerms = [...(terms.boost ?? terms.core)];
  const boostTotal = boostTerms.reduce((a, t) => a + idfOf(index, t), 0);
  const order = [];
  for (let d = 0; d < N; d += 1) {
    if (scores[d] <= 0) continue;
    if (boostTotal > 0) {
      const hit = boostTerms.reduce((a, t) => a + (sectionTerms[d].has(t) ? idfOf(index, t) : 0), 0);
      scores[d] *= 1 + SECTION_BOOST * (hit / boostTotal);
    }
    if (terms.keyinfo && chunks[d].type === 'keyinfo') scores[d] *= KEYINFO_BOOST;
    if (index.bodyLengths[d] < SHORT_BODY_CHARS) scores[d] *= SHORT_BODY_FACTOR;
    order.push(d);
  }
  order.sort((a, b) => scores[b] - scores[a]);
  const top = order.length ? scores[order[0]] : 0;
  // 같은 본문(같은 표가 두 번 실린 경우 등)은 한 번만
  const seen = new Set();
  const perSec = new Map();
  const picked = [];
  for (const d of order) {
    if (picked.length >= k) break;
    const body = bodyOf(chunks[d].text);
    const sec = chunks[d].section;
    if (seen.has(body) || (perSec.get(sec) ?? 0) >= perSection) continue;
    seen.add(body);
    perSec.set(sec, (perSec.get(sec) ?? 0) + 1);
    picked.push(d);
  }
  return picked
    .filter((d) => scores[d] >= top * MIN_RELATIVE_SCORE)
    .map((d) => ({ d, score: scores[d] }));
}

function ratioIn(index, set, d) {
  let hit = 0;
  for (const t of set) {
    const p = index.postings.get(t);
    if (p && tfOf(p, d) > 0) hit += 1;
  }
  return hit / set.size;
}

/** 1위 chunk 가 질문 핵심어를 담은 비율. 질문 표현을 섹션명으로 확장했으면 확장어 기준 비율도 인정한다 (큰 값). */
function coverage(index, terms, d) {
  if (!terms.core.size) return 1;
  const own = ratioIn(index, terms.core, d);
  return terms.expanded?.size ? Math.max(own, ratioIn(index, terms.expanded, d)) : own;
}

/** chunk 본문에서 질문 핵심어가 가장 많이 들어 있는 구간을 발췌한다. */
export function snippet(text, core, size = 260) {
  const body = text.includes('\n') ? text.slice(text.indexOf('\n') + 1) : text;
  if (body.length <= size) return body;
  const lower = body.toLowerCase();
  let best = 0;
  let bestScore = -1;
  for (let s = 0; s < body.length - size + 40; s += 40) {
    const win = lower.slice(s, s + size);
    let sc = 0;
    for (const t of core) if (win.includes(t)) sc += 1;
    if (sc > bestScore) {
      bestScore = sc;
      best = s;
    }
  }
  return `${best > 0 ? '…' : ''}${body.slice(best, best + size)}${best + size < body.length ? '…' : ''}`;
}

/**
 * 질문 → 검색 결과.
 * 반환: { companies, intent: 'single'|'compare'|'none', hits, noEvidence, reason }
 *  reason: no_company | not_loaded | low_match | null
 */
export function search(index, question) {
  const { companies, rest } = detectCompanies(question);
  const loaded = companies.filter((c) => index.companies.has(c.stock));
  const notLoaded = companies.filter((c) => !index.companies.has(c.stock));
  const base = { companies: loaded.map((c) => c.name), notLoaded: notLoaded.map((c) => c.name) };

  if (!companies.length) return { ...base, intent: 'none', hits: [], noEvidence: true, reason: 'no_company' };
  if (!loaded.length) return { ...base, intent: 'none', hits: [], noEvidence: true, reason: 'not_loaded' };

  const interview = INTERVIEW_RE.test(rest);
  let terms = queryTerms(rest);
  const overview = interview || !terms.core.size; // "삼성전자 알려줘" 처럼 기업명만 있으면 사업 개요를 보여 준다
  if (interview) terms = queryTerms(INTERVIEW_QUERY, { expand: false });
  else if (overview) terms = queryTerms(DEFAULT_QUERY, { expand: false });
  const compare = loaded.length >= 2;
  // 면접 질문은 사업 개요·제품·연구개발 등 여러 주제에서 근거를 고르도록 섹션당 2개까지
  const opts = interview ? { perSection: INTERVIEW_PER_SECTION } : {};
  const groups = compare
    ? loaded.map((c) => rank(index, terms, new Set([c.stock]), TOP_K_PER_COMPANY, opts))
    : [rank(index, terms, new Set([loaded[0].stock]), TOP_K, opts)];

  const hits = groups.flat().map(({ d, score }) => {
    const c = index.chunks[d];
    return {
      id: c.id,
      corp_code: c.corp_code,
      year: c.year,
      corp_name: c.corp_name,
      stock_code: c.stock_code,
      report_nm: c.report_nm,
      rcept_no: c.rcept_no,
      rcept_dt: c.rcept_dt,
      section: c.section,
      type: c.type,
      url: c.url,
      score: Number(score.toFixed(3)),
      coverage: Number(coverage(index, terms, d).toFixed(2)),
      snippet: snippet(c.text, terms.core),
      text: c.text,
    };
  });

  // 비교 질문은 각 기업의 1위가 모두 기준을 넘어야 근거가 있다고 본다.
  const tops = groups.map((g) => (g.length ? coverage(index, terms, g[0].d) : 0));
  const noEvidence = !hits.length || (!overview && tops.some((c) => c < MIN_COVERAGE));
  return {
    ...base,
    intent: interview ? 'interview' : compare ? 'compare' : 'single',
    hits: noEvidence ? [] : hits,
    weakHits: noEvidence ? hits.slice(0, 2) : [],
    noEvidence,
    reason: noEvidence ? 'low_match' : null,
  };
}

export const NO_EVIDENCE_MESSAGE = '제공된 공시 문서에서 근거를 찾지 못했습니다.';

/** 기획서 F6·예외 처리: 근거 부족 안내 + 이유 + 수집 기업 목록 + 질문 예시 */
export function noEvidenceMessage(reason, { notLoaded = [], loadedNames = [] } = {}) {
  const why = {
    no_company: '질문에서 기업명을 찾지 못했습니다. 기업명을 넣어 질문해 주세요.',
    not_loaded: `${notLoaded.join(', ')}의 공시는 아직 수집하지 않았습니다.`,
    low_match: '질문과 관련된 내용이 공시에 없거나, 표현이 달라 찾지 못했습니다.',
    no_disclosure: '해당 기간에 접수된 공시가 없습니다.',
  }[reason] ?? '';
  const corp = loadedNames[0] ?? '삼성전자';
  const examples = [`${corp} 직원 수와 평균 근속연수는?`, `${corp}의 주요 사업은?`, `${corp} 최근 6개월 주요 공시`];
  return [
    NO_EVIDENCE_MESSAGE,
    why,
    `검색할 수 있는 기업: ${loadedNames.join(', ') || '(없음)'}`,
    `이런 질문을 해 보세요: ${examples.map((q) => `「${q}」`).join(', ')}`,
  ].filter(Boolean).join('\n');
}

/** 생성 모델 없이 검색 결과만으로 사용자 안내 문장을 만든다. */
export function retrievalAnswer(result, loadedNames) {
  if (result.noEvidence) return noEvidenceMessage(result.reason, { notLoaded: result.notLoaded, loadedNames });
  const byCorp = [...new Set(result.hits.map((h) => `${h.corp_name} ${h.report_nm}`))].join(', ');
  if (result.intent === 'interview') {
    return `면접 예상 질문은 생성 모델이 만들어야 해서 AI 답변 생성이 꺼져 있거나 실패하면 제공되지 않습니다. 대신 질문을 준비할 때 근거로 쓸 ${byCorp}의 사업 개요·주요 제품 부분 ${result.hits.length}곳을 보여 드립니다.`;
  }
  const extra = result.notLoaded.length ? ` (${result.notLoaded.join(', ')}는 아직 수집하지 않아 제외)` : '';
  return `${byCorp}에서 질문과 관련된 부분 ${result.hits.length}곳을 찾았습니다${extra}. 아래 출처의 발췌와 DART 원문을 확인하세요.`;
}

// ---------------------------------------------------------------- F4 최근 이슈 (공시 목록 테이블 조회, 검색 안 씀)
const RECENT_RE = /(최근|요즘|근래|지난).{0,12}(공시|이슈|소식)|주요\s*공시|공시\s*(목록|내역|현황)/;
const MONTHS_RE = /(\d+)\s*(개월|달)/;
const YEARS_RE = /(\d+)\s*년/;
export const RECENT_MAX_ITEMS = 15;
// 지분 변동 신고처럼 자주 올라오지만 취업 준비생에게 '이슈'가 아닌 공시는 뺀다.
const ROUTINE_REPORTS = ['임원주요주주특정증권등소유상황보고서', '최대주주등소유주식변동신고서', '주식등의대량보유상황보고서'];

/** "최근 N개월 공시" 질문이면 { months } 를, 아니면 null 을 돌려준다. 기본 12개월. */
export function detectRecentIntent(question) {
  const q = String(question);
  if (!RECENT_RE.test(q)) return null;
  const m = q.match(MONTHS_RE);
  if (m) return { months: Math.min(Math.max(Number(m[1]), 1), 24) };
  const y = q.match(YEARS_RE);
  if (y && Number(y[1]) <= 2) return { months: Number(y[1]) * 12 };
  return { months: 12 };
}

/** 기준일로부터 months 개월 전 날짜 (YYYYMMDD, KST) */
export function sinceDate(months, now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  kst.setUTCMonth(kst.getUTCMonth() - months);
  return kst.toISOString().slice(0, 10).replace(/-/g, '');
}

const normalizeName = (s) => String(s).replace(/[\sㆍ·•.]/g, '');

/** 공시 목록 항목(DynamoDB) → { answer, sources, excluded } */
export function summarizeDisclosures(corpName, months, items) {
  const isRoutine = (it) => ROUTINE_REPORTS.some((r) => normalizeName(it.report_nm).includes(r));
  const kept = items.filter((it) => !isRoutine(it)).sort((a, b) => String(b.rcept_key).localeCompare(String(a.rcept_key)));
  const excluded = items.length - kept.length;
  const shown = kept.slice(0, RECENT_MAX_ITEMS);
  const fmt = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const sources = shown.map((it, i) => ({
    n: i + 1,
    id: it.rcept_no,
    corp_name: corpName,
    report_nm: it.report_nm,
    section: `접수일 ${fmt(it.rcept_dt)} · 제출인 ${it.flr_nm || '-'}`,
    type: 'disclosure',
    url: it.url,
    score: null,
    snippet: `${fmt(it.rcept_dt)}  ${it.report_nm}${it.is_correction ? '  (정정 공시)' : ''}`,
  }));
  const more = kept.length > shown.length ? ` 그중 최근 ${shown.length}건을 보여 줍니다.` : '';
  const ex = excluded ? ` (임원·주요주주 지분 변동 신고 ${excluded}건은 제외)` : '';
  const answer = kept.length
    ? `${corpName}의 최근 ${months}개월 공시는 ${kept.length}건입니다${ex}.${more} 각 공시의 DART 원문 링크를 확인하세요.`
    : `${corpName}의 최근 ${months}개월 공시를 찾지 못했습니다${ex}.`;
  return { answer, sources, excluded, total: kept.length };
}
