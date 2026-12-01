import { useState } from 'react';
import { findCompany } from '../lib/text.js';

// 기획서 ① 질문 입력: 기업 선택(자동완성, 선택 사항)
export default function CompanyPicker({ companies, value, onChange }) {
  const [query, setQuery] = useState('');

  function pick(text) {
    setQuery(text);
    const c = companies.find((x) => x.corp_name === text) ?? findCompany(text, companies);
    if (c) {
      onChange(c);
      setQuery('');
    }
  }

  return (
    <div className="picker">
      <span className="picker-label">기업</span>
      <div className="chips">
        {companies.map((c) => (
          <button
            type="button"
            key={c.stock}
            className={`chip ${value?.stock === c.stock ? 'on' : ''}`}
            aria-pressed={value?.stock === c.stock}
            onClick={() => onChange(value?.stock === c.stock ? null : c)}
          >
            {c.corp_name}
          </button>
        ))}
      </div>
      <input
        className="picker-search"
        list="company-list"
        placeholder="기업 검색"
        value={query}
        onChange={(e) => pick(e.target.value)}
        aria-label="기업 검색"
      />
      <datalist id="company-list">
        {companies.map((c) => <option key={c.stock} value={c.corp_name} />)}
      </datalist>
    </div>
  );
}
