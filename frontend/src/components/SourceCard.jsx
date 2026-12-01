import { fmtDate, TYPE_LABEL } from '../lib/text.js';

// 기획서 ⑤ 출처 카드: 기업명 · 보고서명(사업연도) · 섹션명 · 접수일 · 근거 발췌 · DART 원문 보기
export default function SourceCard({ src, anchor }) {
  return (
    <div className="src" id={anchor}>
      <div className="src-head">
        <span className="num">{src.n}</span>
        <strong>{src.corp_name}</strong>
        <span>{src.report_nm}</span>
        <span className="badge">{TYPE_LABEL[src.type] ?? src.type}</span>
        {src.rcept_dt && <span className="muted small">접수일 {fmtDate(src.rcept_dt)}</span>}
        <a className="dart" href={src.url} target="_blank" rel="noopener noreferrer">DART 원문 보기 ↗</a>
      </div>
      <div className="section-path">{src.section}</div>
      <pre className="snip">{src.snippet}</pre>
    </div>
  );
}
