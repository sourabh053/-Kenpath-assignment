import { useEffect, useState } from 'react';
import { api, fmtMoney, store, type Session } from './api.ts';
import { useT } from './i18n.ts';

const ROLE_STEP: Record<string, string> = { operator: 'doc_check', lekhpal: 'field_verification', ri: 'review', tehsildar: 'decision' };
const CLOSED = ['approved', 'rejected', 'returned_to_applicant'];
type Tab = 'mine' | 'open' | 'closed';

export function Dashboard({ session }: { session: Session }) {
  const t = useT();
  const [apps, setApps] = useState<any[] | null>(null);
  const [metrics, setMetrics] = useState<any>(null);
  const [tab, setTab] = useState<Tab>(() => store.get<Tab>('tab') ?? 'mine');
  const [query, setQuery] = useState('');

  useEffect(() => {
    api('/applications').then(setApps);
    api('/metrics').then(setMetrics);
  }, []);
  useEffect(() => store.set('tab', tab), [tab]);

  const mine = (a: any) => a.step === ROLE_STEP[session.user.role];
  const byTab = { mine: apps?.filter(mine), open: apps?.filter((a) => !CLOSED.includes(a.step)), closed: apps?.filter((a) => CLOSED.includes(a.step)) };
  const q = query.trim();
  const list = (byTab[tab] ?? []).filter((a) => !q || [a.applicant_name, a.village, a.app_no].some((s) => s.includes(q)));

  return (
    <div className="dashboard">
      {metrics && <Metrics m={metrics} />}
      <div className="tabs" role="tablist">
        {(['mine', 'open', 'closed'] as Tab[]).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'tab active' : 'tab'} onClick={() => setTab(k)}>
            {k === 'mine' ? t.myQueue : k === 'open' ? t.allOpen : t.closed}
            <span className="count">{byTab[k]?.length ?? '–'}</span>
          </button>
        ))}
      </div>
      <input className="search" type="search" placeholder={t.search} value={query} onChange={(e) => setQuery(e.target.value)} />
      {apps && !list.length && <p className="empty">{t.emptyQueue}</p>}
      <ul className="files">
        {list.map((a) => <FileRow key={a.id} a={a} />)}
      </ul>
    </div>
  );
}

function FileRow({ a }: { a: any }) {
  const t = useT();
  const closed = CLOSED.includes(a.step);
  const urgency = closed ? 'closed' : a.days_left < 0 ? 'late' : a.days_left <= 3 ? 'soon' : 'ok';
  return (
    <li>
      <a className={`file ${urgency}`} href={`#/app/${a.id}`}>
        <div className="file-main">
          <strong className="file-name">{a.applicant_name}</strong>
          <span className="file-sub">{a.father_name} · {a.village} · {a.purpose}</span>
          <span className="file-no">{a.app_no}</span>
        </div>
        <div className="file-meta">
          <span className="step-label">{t.steps[a.step]}</span>
          {!closed && <span className={`due ${urgency}`}>{t.daysLeft(a.days_left)}</span>}
          <span className="money">{fmtMoney(a.declared_income)}</span>
          {a.ai_flags > 0 && !closed && <span className="flag">{t.aiFlags(a.ai_flags)}</span>}
          {a.sent_back && <span className="flag returned">{t.sentBack}</span>}
        </div>
      </a>
    </li>
  );
}

function Metrics({ m }: { m: any }) {
  const t = useT();
  const total = m.aiOutcomes.reduce((s: number, o: any) => s + o.n, 0);
  const kept = m.aiOutcomes.filter((o: any) => o.outcome !== 'overridden').reduce((s: number, o: any) => s + o.n, 0);
  const stat = (label: string, value: string | number, tone = '') => (
    <div className={`stat ${tone}`}><span className="stat-value">{value}</span><span className="stat-label">{label}</span></div>
  );
  return (
    <details className="metrics" open>
      <summary>{t.impact} <small>({t.demoData})</small></summary>
      <div className="stats">
        {stat(t.open, m.overview.open)}
        {stat(t.overdue, m.overview.overdue, Number(m.overview.overdue) ? 'bad' : '')}
        {stat(t.avgDays, m.overview.avg_days_to_decision ?? '–')}
        {stat(t.rework, `${m.overview.rework_pct ?? 0}%`)}
        {stat(t.aiAgree, total ? `${Math.round((100 * kept) / total)}% (${kept}/${total})` : '–')}
        {stat(t.aiCost, `₹${(m.aiCost.cost_usd * m.usdInr).toFixed(2)}`)}
        {stat(t.aiCostPerFile, m.aiCost.files ? `₹${((m.aiCost.cost_usd * m.usdInr) / m.aiCost.files).toFixed(2)}` : '–')}
      </div>
      <p className="stat-foot">
        {t.stepTime}: {Object.values(ROLE_STEP).map((step) => m.stepHours.find((s: any) => s.step === step)).filter(Boolean)
          .map((s: any) => `${t.steps[s.step]} ${s.avg_hours} ${t.hours}`).join(' · ')}
        {' — '}{m.aiCost.calls} {t.calls}, {m.aiCost.cache_hits} {t.cacheHits}
      </p>
    </details>
  );
}
