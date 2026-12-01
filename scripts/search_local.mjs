// 디버깅용: S3 index/ 의 chunk 묶음 파일을 내려받아 로컬에서 검색한다 (API·일일 한도와 무관).
//   bash scripts/search_local.sh "삼성전자 직원 수"            # 질문 1개
//   bash scripts/search_local.sh                               # docs/sample-questions.txt 전체
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildIndex, search, retrievalAnswer } from '../src/qa/search.mjs';

const dir = process.argv[2];
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const chunks = walk(dir).filter((f) => f.endsWith('.jsonl'))
  .flatMap((f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
const t0 = Date.now();
const index = buildIndex(chunks);
console.log(`chunk ${chunks.length}개, 색인 ${Date.now() - t0} ms, 기업: ${[...index.companies.values()].map((c) => `${c.corp_name}(${c.chunks})`).join(', ')}`);

const questions = process.argv.slice(3);
const names = [...index.companies.values()].map((c) => c.corp_name);
for (const q of questions) {
  const t = Date.now();
  const r = search(index, q);
  console.log(`\nQ. ${q}  [${r.intent}${r.reason ? ` / ${r.reason}` : ''}, ${Date.now() - t} ms]`);
  console.log(`A. ${retrievalAnswer(r, names)}`);
  for (const [i, h] of [...r.hits, ...(r.weakHits ?? []).map((x) => ({ ...x, weak: true }))].entries()) {
    console.log(`  ${h.weak ? '(약)' : `[${i + 1}]`} ${h.corp_name} | ${h.section} | ${h.type} | score ${h.score} | cov ${h.coverage}`);
    console.log(`      ${h.snippet.replace(/\n/g, ' / ').slice(0, 150)}`);
  }
}
