import { useCallback, useEffect, useRef, useState } from 'react';
import { getApi, AuthError, isMock } from './lib/api.js';
import { buildQuestion, findCompany } from './lib/text.js';
import LoginCard from './components/LoginCard.jsx';
import CompanyPicker from './components/CompanyPicker.jsx';
import Composer from './components/Composer.jsx';
import Turn from './components/Turn.jsx';
import StatusPanel from './components/StatusPanel.jsx';

export default function App() {
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState('');
  const [token, setToken] = useState(null);
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState(null);
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState([]);
  const [usage, setUsage] = useState(null);
  const bottomRef = useRef(null);

  const companies = health?.checks?.find((c) => c.name === 's3:search-index')?.detail?.companies ?? [];
  const busy = turns.some((t) => t.status === 'loading');

  const loadHealth = useCallback(async () => {
    setHealthError('');
    try {
      const api = await getApi();
      setHealth(await api.health());
    } catch (e) {
      setHealthError(e.message);
    }
  }, []);

  useEffect(() => { loadHealth(); }, [loadHealth]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [turns.length]);

  async function login(mail, password) {
    const api = await getApi();
    const t = await api.login(mail, password);
    setToken(t);
    setEmail(mail);
  }

  async function ask(text) {
    const { question, scope } = buildQuestion(text, company, companies);
    if (!question || busy) return;
    const id = `${Date.now()}`;
    const target = findCompany(question, companies);
    setTurns((ts) => [...ts, { id, question: text.trim(), scope, target, status: 'loading' }]);
    setDraft('');
    try {
      const api = await getApi();
      const res = await api.chat(token, question);
      setUsage({ used: res.usedToday, limit: res.dailyLimit });
      setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, status: 'done', res } : t)));
    } catch (e) {
      if (e instanceof AuthError) setToken(null);
      setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, status: 'error', error: e.message, code: e.status } : t)));
    }
  }

  async function sendFeedback(id, rating) {
    const turn = turns.find((t) => t.id === id);
    if (!turn?.res?.logId) return;
    try {
      const api = await getApi();
      await api.feedback(token, turn.res.logId, rating);
      setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, feedback: rating, feedbackError: '' } : t)));
    } catch (e) {
      if (e instanceof AuthError) setToken(null);
      setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, feedbackError: e.message } : t)));
    }
  }

  const ok = health?.status === 'ok';
  return (
    <div className="page">
      <header className="top">
        <div>
          <h1>공시로 읽는 기업분석</h1>
          <p className="sub">DART 사업보고서에서 근거를 찾아 출처와 함께 보여 주는 취업 준비생용 기업분석 챗봇</p>
        </div>
        <div className="row">
          {isMock && <span className="badge warn">개발용 가짜 API</span>}
          {health
            ? <span className={`badge ${ok ? 'ok' : 'bad'}`}>{ok ? `정상 · 기업 ${companies.length}곳 검색 가능` : '점검 필요'}</span>
            : <span className={`badge ${healthError ? 'bad' : ''}`}>{healthError ? '서버 연결 실패' : '상태 확인 중'}</span>}
          {health && <span className={`badge ${health.generation ? 'blue' : 'warn'}`}>{health.generation ? 'AI 답변 생성 켜짐' : '검색 전용 모드'}</span>}
        </div>
      </header>

      {!token ? (
        <LoginCard onLogin={login} />
      ) : (
        <>
          <section className="card thread" aria-live="polite">
            {turns.length === 0 && (
              <div className="empty">
                <strong>지원하려는 기업에 대해 질문해 보세요.</strong>
                <p>사업 구조, 직원 수·근속연수·급여, 최근 공시를 사업보고서 원문과 함께 찾아 드립니다.</p>
              </div>
            )}
            {turns.map((t) => (
              <Turn key={t.id} turn={t} onFeedback={(r) => sendFeedback(t.id, r)} onExample={setDraft} />
            ))}
            <div ref={bottomRef} />
          </section>

          <section className="card composer-card">
            <CompanyPicker companies={companies} value={company} onChange={setCompany} />
            <Composer
              value={draft}
              onChange={setDraft}
              onSubmit={() => ask(draft)}
              busy={busy}
              company={company ?? companies[0]}
              usage={usage}
              email={email}
            />
          </section>
        </>
      )}

      <StatusPanel health={health} error={healthError} onRefresh={loadHealth} companies={companies} />
      <footer>DART(금융감독원 전자공시) 공개 공시를 OpenDART API 로 수집해 사용합니다.</footer>
    </div>
  );
}
