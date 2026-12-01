export default function StatusPanel({ health, error, onRefresh, companies }) {
  return (
    <section className="card">
      <details>
        <summary>시스템 상태 (검색 가능 기업, 백엔드 점검)</summary>
        {error && <p className="error">API 에 연결하지 못했습니다: {error}</p>}
        {health && (
          <>
            <table>
              <thead><tr><th>점검 항목</th><th>결과</th><th>응답 시간</th></tr></thead>
              <tbody>
                {health.checks.map((c) => (
                  <tr key={c.name}><td>{c.name}</td><td>{c.ok ? '✅ 정상' : `❌ ${c.error ?? '실패'}`}</td><td>{c.ms} ms</td></tr>
                ))}
              </tbody>
            </table>
            <table>
              <thead><tr><th>검색 가능 기업</th><th>보고서</th><th>chunk 수</th></tr></thead>
              <tbody>
                {companies.length
                  ? companies.map((c) => <tr key={c.stock}><td>{c.corp_name}</td><td>{c.report_nm}</td><td>{c.chunks}</td></tr>)
                  : <tr><td colSpan={3}>아직 적재된 공시가 없습니다 (scripts/ingest.sh 실행 필요)</td></tr>}
              </tbody>
            </table>
            <p className="muted small">
              리전 {health.region} · 스테이지 {health.stage} · 모델 {health.modelId}
              {health.bedrockAccount && health.bedrockAccount !== 'self' ? ` (계정 ${health.bedrockAccount} 의 Bedrock)` : ''}
              {' '}· 하루 질문 {health.dailyLimit}회 · {new Date(health.time).toLocaleString('ko-KR')}
            </p>
          </>
        )}
        <button type="button" className="ghost" onClick={onRefresh}>다시 확인</button>
      </details>
    </section>
  );
}
