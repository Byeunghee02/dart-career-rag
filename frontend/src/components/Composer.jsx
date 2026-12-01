import { exampleQuestions } from '../lib/text.js';

export default function Composer({ value, onChange, onSubmit, busy, company, usage, email }) {
  const limitReached = usage && usage.used >= usage.limit;
  return (
    <div className="composer">
      <div className="examples">
        {exampleQuestions(company).map((q) => (
          <button type="button" className="chip small" key={q} onClick={() => onChange(q)}>{q}</button>
        ))}
      </div>
      <form
        className="composer-row"
        onSubmit={(e) => { e.preventDefault(); onSubmit(); }}
      >
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSubmit(); } }}
          placeholder={company ? `예: ${company.corp_name} 직원 수와 평균 근속연수는?` : '질문을 입력하세요'}
          maxLength={500}
          rows={2}
          aria-label="질문"
        />
        <button type="submit" disabled={busy || !value.trim() || limitReached}>{busy ? '찾는 중…' : '질문'}</button>
      </form>
      <div className="composer-meta">
        <span>Enter 로 보내기 · Shift+Enter 줄바꿈 · 최대 500자</span>
        <span>{email}{usage ? ` · 오늘 ${usage.used}/${usage.limit}회 사용` : ''}</span>
      </div>
    </div>
  );
}
