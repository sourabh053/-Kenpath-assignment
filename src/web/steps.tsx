import { useRef, useState, type ReactNode } from 'react';
import { api, fmtMoney } from './api.ts';
import { useT } from './i18n.ts';

type PanelProps = { app: any; act: (body: object) => Promise<void>; aiEnabled: boolean };
type Source = { source: string; annual_amount: number; basis: string };

function useAi(app: any, task: string) {
  const [entry, setEntry] = useState<any>(app.ai[task] ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const run = async (body: object = {}) => {
    setLoading(true); setError(false);
    try { const e = await api(`/applications/${app.id}/ai/${task}`, body); setEntry(e); return e; }
    catch { setError(true); return null; }
    finally { setLoading(false); }
  };
  return { result: entry?.result, entry, loading, error, run };
}

function useSubmit(act: PanelProps['act']) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (body: object) => {
    setBusy(true); setError('');
    try { await act(body); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return { submit, busy, error };
}

function AiBox({ enabled, label, ai, onRun, disabled, children }: { enabled: boolean; label: string; ai: ReturnType<typeof useAi>; onRun: () => void; disabled?: boolean; children?: ReactNode }) {
  const t = useT();
  if (!enabled) return <p className="ai-off">{t.aiOff}</p>;
  return (
    <div className={`ai-box ${ai.loading ? 'loading' : ''}`} aria-live="polite">
      <div className="ai-head">
        <span className="ai-badge">AI</span>
        <span className="ai-note">{t.aiNote}</span>
        <button className="secondary small" onClick={onRun} disabled={ai.loading || disabled}>{ai.loading ? t.aiRunning : ai.result ? t.aiRerun : label}</button>
      </div>
      {ai.error && <p className="error">{t.aiFailed}</p>}
      {ai.result && children}
    </div>
  );
}

const Err = ({ msg }: { msg: string }) => (msg ? <p className="error" role="alert">{msg}</p> : null);

// Step 1 — Tehsil operator: cross-check documents against the form.
export function DocCheckPanel({ app, act, aiEnabled }: PanelProps) {
  const t = useT();
  const ai = useAi(app, 'doc_check');
  const [note, setNote] = useState(ai.result?.suggested_note ?? '');
  const s = useSubmit(act);
  const r = ai.result;
  const run = async () => { const e = await ai.run({ force: !!r }); if (e) setNote(e.result.suggested_note); };

  return (
    <section className="panel action">
      <h2>{t.steps.doc_check}</h2>
      <AiBox enabled={aiEnabled} label={t.runDocCheck} ai={ai} onRun={run}>
        {r && <>
          <p>{r.summary}</p>
          {r.mismatches.length > 0 && <><h3>{t.mismatches}</h3><ul className="issues">{r.mismatches.map((m: any, i: number) => <li key={i} className={m.severity}><span className="sev">{m.severity === 'major' ? t.major : t.minor}</span>{m.issue}</li>)}</ul></>}
          {r.missing_documents.length > 0 && <><h3>{t.missingDocs}</h3><ul className="issues">{r.missing_documents.map((d: string) => <li key={d} className="major">{d}</li>)}</ul></>}
          <details><summary>{t.extracted}</summary>
            <div className="table-wrap"><table><thead><tr><th>{t.document}</th><th>{t.name}</th><th>{t.father}</th><th>{t.address}</th></tr></thead>
              <tbody>{r.extracted.map((x: any, i: number) => <tr key={i}><td>{x.document}</td><td>{x.name}</td><td>{x.father_name}</td><td>{x.address}</td></tr>)}</tbody></table></div>
          </details>
          <p className="suggestion">{t.suggests}: <strong>{t.suggestions[r.suggestion]}</strong></p>
        </>}
      </AiBox>
      <label>{t.note}<textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} /></label>
      <Err msg={s.error} />
      <div className="buttons">
        <button className="primary" disabled={s.busy} onClick={() => s.submit({ action: 'forward', note })}>{t.forward}</button>
        <button className="danger" disabled={s.busy || !note.trim()} title={note.trim() ? '' : t.noteRequired} onClick={() => s.submit({ action: 'return_to_applicant', note })}>{t.returnToApplicant}</button>
      </div>
    </section>
  );
}

export function UploadDocument({ id, onDone }: { id: number; onDone: () => void }) {
  const t = useT();
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const upload = (file?: File) => {
    if (!file || !label.trim()) return setError(t.docLabel);
    if (file.size > 5_000_000) return setError('≤ 5 MB');
    const reader = new FileReader();
    reader.onload = async () => {
      setBusy(true); setError('');
      try {
        await api(`/applications/${id}/documents`, { label, mime: file.type, data: String(reader.result).split(',')[1] });
        setLabel(''); onDone();
      } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    };
    reader.readAsDataURL(file);
  };
  return (
    <div className="upload">
      <input placeholder={t.docLabel} value={label} onChange={(e) => setLabel(e.target.value)} aria-label={t.docLabel} />
      <label className={`secondary button ${busy ? 'disabled' : ''}`}>
        {t.addDocument}
        <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" capture="environment" hidden disabled={busy} onChange={(e) => upload(e.target.files?.[0])} />
      </label>
      <Err msg={error} />
    </div>
  );
}

export function SourcesTable({ sources, declared, onChange }: { sources: Source[]; declared: number; onChange?: (s: Source[]) => void }) {
  const t = useT();
  const total = sources.reduce((s, x) => s + Math.max(0, Math.round(Number(x.annual_amount) || 0)), 0);
  const diff = declared ? Math.round(((total - declared) / declared) * 100) : 0;
  const set = (i: number, k: keyof Source, v: string) => onChange?.(sources.map((s, j) => (j === i ? { ...s, [k]: k === 'annual_amount' ? Number(v) : v } : s)));
  return (
    <div className={`sources ${onChange ? 'editing' : ''}`}>
      <div className="table-wrap">
        <table>
          <thead><tr><th>{t.source}</th><th className="num">{t.amount}</th><th>{t.basis}</th>{onChange && <th />}</tr></thead>
          <tbody>
            {sources.map((s, i) => onChange ? (
              <tr key={i}>
                <td><input value={s.source} onChange={(e) => set(i, 'source', e.target.value)} aria-label={t.source} placeholder={t.source} /></td>
                <td><input type="number" inputMode="numeric" min={0} value={s.annual_amount || ''} onChange={(e) => set(i, 'annual_amount', e.target.value)} aria-label={t.amount} placeholder={t.amount} /></td>
                <td><input value={s.basis} onChange={(e) => set(i, 'basis', e.target.value)} aria-label={t.basis} placeholder={t.basis} /></td>
                <td><button className="link" onClick={() => onChange(sources.filter((_, j) => j !== i))}>{t.remove}</button></td>
              </tr>
            ) : (
              <tr key={i}><td>{s.source}</td><td className="num">{fmtMoney(s.annual_amount)}</td><td>{s.basis}</td></tr>
            ))}
          </tbody>
          <tfoot><tr><th>{t.total}</th><th className="num">{fmtMoney(total)}</th><th colSpan={onChange ? 2 : 1}>
            <span className={`diff ${Math.abs(diff) > 20 ? 'warn' : ''}`}>{t.diff(diff)}</span>
          </th></tr></tfoot>
        </table>
      </div>
      {onChange && <button className="link" onClick={() => onChange([...sources, { source: '', annual_amount: 0, basis: '' }])}>+ {t.addRow}</button>}
      {Math.abs(diff) > 20 && <p className="warn-text">{t.diffWarn}</p>}
    </div>
  );
}

// Step 2 — Lekhpal: rough notes (typed or dictated in Hindi) → structured, editable field report.
export function FieldPanel({ app, act, aiEnabled }: PanelProps) {
  const t = useT();
  const ai = useAi(app, 'field_report');
  const [notes, setNotes] = useState('');
  const [sources, setSources] = useState<Source[]>(ai.result?.sources ?? app.declared_sources.map((s: any) => ({ ...s, basis: s.basis ?? '' })));
  const [report, setReport] = useState(ai.result?.report_text ?? '');
  const [listening, setListening] = useState(false);
  const rec = useRef<any>(null);
  const s = useSubmit(act);
  const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

  const dictate = () => {
    if (listening) return rec.current?.stop();
    const r = new SR();
    r.lang = 'hi-IN'; r.continuous = true; r.interimResults = false;
    r.onresult = (e: any) => setNotes((n) => `${n} ${Array.from(e.results).slice(e.resultIndex).map((x: any) => x[0].transcript).join(' ')}`.trim());
    r.onend = () => setListening(false);
    r.start(); rec.current = r; setListening(true);
  };
  const run = async () => {
    const e = await ai.run({ notes, force: true });
    if (e) { setSources(e.result.sources); setReport(e.result.report_text); }
  };

  return (
    <section className="panel action">
      <h2>{t.steps.field_verification}</h2>
      <label>{t.fieldNotes}
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder={t.fieldNotesHint} />
      </label>
      <div className="buttons">
        {SR && <button className={`secondary ${listening ? 'recording' : ''}`} onClick={dictate}>{listening ? t.stopSpeak : t.speak}</button>}
      </div>
      <AiBox enabled={aiEnabled} label={t.draftReport} ai={ai} onRun={run} disabled={!notes.trim()}>
        {ai.result?.gaps?.length > 0 && <><h3>{t.gaps}</h3><ul className="issues">{ai.result.gaps.map((g: string) => <li key={g} className="minor">{g}</li>)}</ul></>}
      </AiBox>
      <h3>{t.incomeSources}</h3>
      <SourcesTable sources={sources} declared={app.declared_income} onChange={setSources} />
      <label>{t.reportText}<textarea value={report} onChange={(e) => setReport(e.target.value)} rows={5} /></label>
      <Err msg={s.error} />
      <div className="buttons">
        <button className="primary" disabled={s.busy || !report.trim() || !sources.length}
          onClick={() => s.submit({ action: 'submit_report', field_report: { sources, report_text: report } })}>{t.submitReport}</button>
      </div>
    </section>
  );
}

// Step 3 — Revenue Inspector: AI review against the rules (RAG), with citations.
export function ReviewPanel({ app, act, aiEnabled }: PanelProps) {
  const t = useT();
  const ai = useAi(app, 'review');
  const r = ai.result;
  const [recommend, setRecommend] = useState<'approve' | 'reject'>(r?.suggestion === 'reject' ? 'reject' : 'approve');
  const [note, setNote] = useState(r?.suggested_note ?? '');
  const s = useSubmit(act);
  const run = async () => {
    const e = await ai.run({ force: !!r });
    if (e) { setNote(e.result.suggested_note); if (e.result.suggestion !== 'send_back') setRecommend(e.result.suggestion); }
  };
  const ruleById = (id: number) => r?.rules?.find((c: any) => c.id === id);

  return (
    <section className="panel action">
      <h2>{t.steps.review}</h2>
      <AiBox enabled={aiEnabled} label={t.runReview} ai={ai} onRun={run}>
        {r && <>
          <p>{r.summary}</p>
          <h3>{t.redFlags}</h3>
          {r.red_flags.length ? (
            <ul className="issues">{r.red_flags.map((f: any, i: number) => (
              <li key={i} className="major">{f.issue}
                <details className="cite"><summary>{t.rule} {f.rule_id}: {ruleById(f.rule_id)?.section}</summary><p>{ruleById(f.rule_id)?.content}</p></details>
              </li>))}</ul>
          ) : <p>{t.noFlags}</p>}
          <p className="suggestion">{t.suggests}: <strong>{t.suggestions[r.suggestion]}</strong></p>
        </>}
      </AiBox>
      <fieldset className="choice">
        <label><input type="radio" checked={recommend === 'approve'} onChange={() => setRecommend('approve')} /> {t.recommendApprove}</label>
        <label><input type="radio" checked={recommend === 'reject'} onChange={() => setRecommend('reject')} /> {t.recommendReject}</label>
      </fieldset>
      <label>{t.note}<textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} /></label>
      <Err msg={s.error} />
      <div className="buttons">
        <button className="primary" disabled={s.busy || !note.trim()} title={note.trim() ? '' : t.noteRequired} onClick={() => s.submit({ action: 'recommend', recommend, note })}>{t.sendRecommendation}</button>
        <button className="secondary" disabled={s.busy || !note.trim()} title={note.trim() ? '' : t.noteRequired} onClick={() => s.submit({ action: 'send_back', note })}>{t.sendBack}</button>
      </div>
    </section>
  );
}

// Step 4 — Tehsildar: decides first, then AI drafts the order in plain Hindi for that decision.
export function DecisionPanel({ app, act, aiEnabled }: PanelProps) {
  const t = useT();
  const ai = useAi(app, 'draft_order');
  const rec = app.recommendation;
  const [decision, setDecision] = useState<'approve' | 'reject'>(ai.entry?.decision ?? rec?.recommend ?? 'approve');
  const [reason, setReason] = useState('');
  const [order, setOrder] = useState(ai.result?.order_text ?? '');
  const s = useSubmit(act);
  const run = async () => { const e = await ai.run({ decision, reason }); if (e) setOrder(e.result.order_text); };
  const finalize = () => {
    if (!confirm(decision === 'approve' ? t.confirmApprove : t.confirmReject)) return;
    s.submit({ action: decision, note: reason, order_text: order });
  };

  return (
    <section className="panel action">
      <h2>{t.steps.decision}</h2>
      {rec && <p className={`rec ${rec.recommend}`}>{t.riSays}: <strong>{rec.recommend === 'approve' ? t.recommendApprove : t.recommendReject}</strong> — {rec.note}</p>}
      <fieldset className="choice">
        <legend>{t.yourDecision}</legend>
        <label><input type="radio" checked={decision === 'approve'} onChange={() => setDecision('approve')} /> {t.issue}</label>
        <label><input type="radio" checked={decision === 'reject'} onChange={() => setDecision('reject')} /> {t.reject}</label>
      </fieldset>
      <label>{t.reason}<textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} /></label>
      <AiBox enabled={aiEnabled} label={t.draftOrder} ai={ai} onRun={run} />
      <label>{t.orderText}<textarea className="order-text" value={order} onChange={(e) => setOrder(e.target.value)} rows={8} /></label>
      <Err msg={s.error} />
      <div className="buttons">
        <button className={decision === 'approve' ? 'primary' : 'danger'} disabled={s.busy || !order.trim() || (decision === 'reject' && !reason.trim())}
          title={!order.trim() ? t.orderRequired : decision === 'reject' && !reason.trim() ? t.noteRequired : ''} onClick={finalize}>
          {decision === 'approve' ? t.issue : t.reject}
        </button>
        <button className="secondary" disabled={s.busy || !reason.trim()} title={reason.trim() ? '' : t.noteRequired} onClick={() => s.submit({ action: 'send_back', note: reason })}>{t.sendBack}</button>
      </div>
    </section>
  );
}
