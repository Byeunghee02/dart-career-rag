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

const TABLE_LINE = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR = /^\s*\|(\s*:?-{2,}:?\s*\|)+\s*$/;

function tableCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

/** 생성 답변을 문단과 표로 나눈다 (F2 비교 질문은 파이프 표로 온다).
 *  "| 항목 | A | B |" 가 두 줄 이상 이어지면 표, 나머지 줄은 text 블록. 구분선(|---|) 줄은 버린다.
 *  반환: [{ type: 'text', text }, { type: 'table', header: [...], rows: [[...]] }] */
export function parseAnswerBlocks(answer) {
  const lines = String(answer ?? '').split('\n');
  const blocks = [];
  const pushText = (line) => {
    const last = blocks[blocks.length - 1];
    if (last?.type === 'text') last.text += `\n${line}`;
    else blocks.push({ type: 'text', text: line });
  };
  for (let i = 0; i < lines.length;) {
    if (!TABLE_LINE.test(lines[i])) { pushText(lines[i]); i += 1; continue; }
    let j = i;
    while (j < lines.length && TABLE_LINE.test(lines[j])) j += 1;
    const rows = lines.slice(i, j).filter((l) => !TABLE_SEPARATOR.test(l)).map(tableCells);
    if (rows.length >= 2) {
      const width = rows[0].length;
      blocks.push({
        type: 'table',
        header: rows[0],
        rows: rows.slice(1).map((r) => Array.from({ length: width }, (_, k) => r[k] ?? '')),
      });
    } else {
      lines.slice(i, j).forEach(pushText);
    }
    i = j;
  }
  return blocks
    .map((b) => (b.type === 'text' ? { ...b, text: b.text.replace(/^\n+|\n+$/g, '') } : b))
    .filter((b) => b.type !== 'text' || b.text);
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

/** 답변에 인용된 출처 번호 집합 ([1][2] → {1, 2}) */
export function citedNumbers(answer) {
  return new Set([...String(answer ?? '').matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1])));
}

/** 카드로 보여 줄 본문 출처: AI 답변이면 인용된 것만(인용이 하나도 없으면 전부), 아니면 전부. 공시 목록은 제외. */
export function visiblePassages(res) {
  const passages = res?.sources?.filter((s) => s.type !== 'disclosure') ?? [];
  if (res?.mode !== 'generation') return passages;
  const cited = citedNumbers(res.answer);
  return cited.size ? passages.filter((s) => cited.has(s.n)) : passages;
}
