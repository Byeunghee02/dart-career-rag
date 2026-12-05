import {
  resultBadge, splitCitations, extractExamples, noEvidenceLines, parseAnswerBlocks, visiblePassages,
} from '../lib/text.js';
import SourceCard from './SourceCard.jsx';

// 생성 답변의 [1][2] 인용 번호 → 해당 출처 카드로 이동 (기획서 ⑤)
function Cited({ text, turnId }) {
  return splitCitations(text).map((seg, i) => (seg.cite
    ? <a key={i} className="cite" href={`#src-${turnId}-${seg.cite}`}>{seg.cite}</a>
    : <span key={i}>{seg.text}</span>));
}

function AnswerText({ res, turnId }) {
  if (res.noEvidence) {
    return (
      <div className="answer">
        {noEvidenceLines(res.answer).map((l, i) => <p key={i} className={i === 0 ? 'strong' : ''}>{l}</p>)}
      </div>
    );
  }
  // F2 비교 질문은 표, 나머지는 문단 (F5 예상 질문은 번호 붙은 줄로 온다)
  return (
    <div className="answer">
      {parseAnswerBlocks(res.answer).map((b, i) => (b.type === 'table' ? (
        <div className="table-wrap" key={i}>
          <table className="answer-table">
            <thead><tr>{b.header.map((h, k) => <th key={k} scope="col"><Cited text={h} turnId={turnId} /></th>)}</tr></thead>
            <tbody>
              {b.rows.map((r, ri) => (
                <tr key={ri}>{r.map((c, k) => (k === 0
                  ? <th key={k} scope="row"><Cited text={c} turnId={turnId} /></th>
                  : <td key={k}><Cited text={c} turnId={turnId} /></td>))}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p key={i}><Cited text={b.text} turnId={turnId} /></p>))}
    </div>
  );
}

export default function Turn({ turn, onFeedback, onExample }) {
  const { id, question, status, res, error, target } = turn;
  const badge = resultBadge(res);
  const examples = res?.noEvidence ? extractExamples(res.answer) : [];
  const disclosures = res?.sources?.filter((s) => s.type === 'disclosure') ?? [];
  // AI 답변이면 답변에 인용된 출처만 카드로 보여 준다 (4주차: 인용 안 된 무관한 카드가 근거를 흐림)
  const passages = visiblePassages(res);
  const unverified = res?.unverifiedNumbers ?? [];

  return (
    <article className="turn">
      <div className="question">
        {turn.scope && <span className="scope" title="선택한 기업으로 질문했습니다">{turn.scope}</span>}
        <span className="bubble">{question}</span>
      </div>

      {status === 'loading' && (
        <div className="bot loading">
          <span className="dot" /> {target ? `${target.corp_name} · ${target.report_nm} 기준으로 찾는 중…` : '공시를 검색하는 중…'}
        </div>
      )}

      {status === 'error' && (
        <div className="bot">
          <span className="badge bad">{turn.code === 429 ? '오늘 한도 초과' : '오류'}</span>
          <p className="answer">{error}</p>
        </div>
      )}

      {status === 'done' && (
        <div className="bot">
          <div className="row">
            <span className={`badge ${badge.tone}`}>{badge.label}</span>
            <span className="muted small">응답 {res.latencyMs} ms</span>
          </div>
          <AnswerText res={res} turnId={id} />

          {unverified.length > 0 && (
            <p className="notice">출처 원문에서 그대로 찾지 못한 숫자가 있습니다({unverified.join(', ')}). 단위 환산·계산 결과일 수 있으니 출처 카드의 원문으로 확인하세요.</p>
          )}
          {res.generationError && <p className="notice">AI 답변 생성에 실패해 검색 결과만 보여 줍니다: {res.generationError}</p>}
          {res.mode === 'bm25' && !res.noEvidence && (
            <p className="notice">AI 답변 생성이 꺼져 있어 공시에서 찾은 근거 발췌를 보여 줍니다.</p>
          )}

          {examples.length > 0 && (
            <div className="examples">
              {examples.map((q) => <button type="button" className="chip small" key={q} onClick={() => onExample(q)}>{q}</button>)}
            </div>
          )}

          {passages.length > 0 && (
            <div className="sources">
              {passages.map((s) => <SourceCard key={s.id} src={s} anchor={`src-${id}-${s.n}`} />)}
            </div>
          )}

          {disclosures.length > 0 && (
            <ol className="disclosures">
              {disclosures.map((s) => (
                <li key={s.id}>
                  <span className="date">{s.snippet.slice(0, 10)}</span>
                  <a href={s.url} target="_blank" rel="noopener noreferrer">{s.report_nm}</a>
                  {s.snippet.includes('정정') && <span className="badge">정정</span>}
                </li>
              ))}
            </ol>
          )}

          <div className="row feedback">
            <button type="button" className={`ghost ${turn.feedback === 'up' ? 'on' : ''}`} onClick={() => onFeedback('up')} aria-pressed={turn.feedback === 'up'}>👍 도움이 됐어요</button>
            <button type="button" className={`ghost ${turn.feedback === 'down' ? 'on' : ''}`} onClick={() => onFeedback('down')} aria-pressed={turn.feedback === 'down'}>👎 아쉬워요</button>
            {turn.feedback && <span className="muted small">피드백이 저장됐습니다</span>}
            {turn.feedbackError && <span className="error small">{turn.feedbackError}</span>}
          </div>
          <p className="disclaimer">공시 기준 시점의 정보이며, 투자·채용 판단의 근거가 아닙니다.</p>
        </div>
      )}
    </article>
  );
}
