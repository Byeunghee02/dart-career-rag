// 화면에서 쓰는 순수 함수 (tests/text.test.js 에서 단위 테스트)

/** "삼성전자는 ... [1][2]." → [{ text }, { cite: 1 }, { cite: 2 }, { text: '.' }] */
export function splitCitations(answer) {
  const out = [];
  const re = /\[(\d{1,2})\]/g;
  let last = 0;
  let m;
  const s = String(answer ?? '');
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    out.push({ cite: Number(m[1]) });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

/** 근거 부족 안내의 「예시 질문」 들을 꺼낸다 (클릭하면 입력창에 채움). */
export function extractExamples(answer) {
  return [...String(answer ?? '').matchAll(/「([^」]+)」/g)].map((m) => m[1]);
}

/** 근거 부족 안내에서 예시 줄을 뺀 본문 줄 */
export function noEvidenceLines(answer) {
  return String(answer ?? '').split('\n').filter((l) => l && !l.startsWith('이런 질문을 해 보세요'));
}

/** 질문에 언급된 (검색 가능한) 기업 — "{기업} · {보고서} 기준으로 찾는 중" 표시용 */
export function findCompany(question, companies) {
  const q = String(question ?? '').toLowerCase();
  return companies.find((c) => [c.corp_name, ...(c.aliases ?? [])]
    .some((a) => a && q.includes(String(a).toLowerCase()))) ?? null;
}

/** 기업을 선택했고 질문에 (검색 가능한) 기업명이 하나도 없으면 선택한 기업명을 앞에 붙여 보낸다.
 *  반환: { question: 실제로 보낼 질문, scope: 붙인 기업명 또는 null } */
export function buildQuestion(text, company, companies = []) {
  const t = String(text ?? '').trim();
  if (!company || !t) return { question: t, scope: null };
  if (findCompany(t, [company, ...companies])) return { question: t, scope: null };
  return { question: `${company.corp_name} ${t}`, scope: company.corp_name };
}

export function fmtDate(d) {
  const s = String(d ?? '');
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : s;
}

export const TYPE_LABEL = { text: '본문', table: '표', keyinfo: '주요정보', disclosure: '공시' };

/** 응답 모드·근거 여부 → 배지 */
export function resultBadge(res) {
  if (!res) return null;
  if (res.noEvidence) return { tone: 'warn', label: '근거 부족' };
  if (res.mode === 'generation') return { tone: 'blue', label: 'AI 답변' };
  if (res.mode === 'disclosure-list') return { tone: 'ok', label: `공시 목록 ${res.sources.length}건` };
  return { tone: 'ok', label: `검색 결과 ${res.sources.length}건` };
}

/** 예시 질문: 선택한 기업(없으면 첫 번째 검색 가능 기업) 기준 */
export function exampleQuestions(company) {
  const n = company?.corp_name ?? '삼성전자';
  return [`${n}의 주요 사업은?`, `${n} 직원 수와 평균 근속연수는?`, `${n} 1인 평균 급여액`, `${n} 최근 6개월 주요 공시`];
}
