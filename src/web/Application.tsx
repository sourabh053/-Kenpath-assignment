import { useCallback, useEffect, useState } from 'react';
import { api, fmtDate, fmtMoney, type Session } from './api.ts';
import { useT } from './i18n.ts';
import { DocCheckPanel, FieldPanel, ReviewPanel, DecisionPanel, UploadDocument, SourcesTable } from './steps.tsx';

const STEPS = ['doc_check', 'field_verification', 'review', 'decision'];
const STEP_ROLE: Record<string, string> = { doc_check: 'operator', field_verification: 'lekhpal', review: 'ri', decision: 'tehsildar' };

export function Application({ id, session }: { id: number; session: Session }) {
  const t = useT();
  const [app, setApp] = useState<any>(null);
  const [flash, setFlash] = useState('');
  const reload = useCallback(() => api(`/applications/${id}`).then(setApp), [id]);
  useEffect(() => { reload(); }, [reload]);

  if (!app) return <p className="empty">…</p>;

  const myTurn = STEP_ROLE[app.step] === session.user.role;
  const act = async (body: object) => {
    await api(`/applications/${id}/action`, body);
    setFlash(t.done);
    await reload();
    scrollTo({ top: 0, behavior: 'smooth' });
  };
  const panelProps = { app, act, reload, aiEnabled: app.aiEnabled };
  const stepIdx = STEPS.indexOf(app.step);
  const closed = stepIdx === -1;
  const daysLeft = Math.ceil((new Date(app.due_at).getTime() - Date.now()) / 86400_000);

  return (
    <article className="application">
      <a href="#/" className="back">{t.back}</a>
      {flash && <p className="flash" role="status">{flash}</p>}

      <header className={`file-cover ${closed ? 'stamped' : ''}`}>
        <span className="file-tab">{app.app_no}</span>
        {closed && <Stamp step={app.step} />}
        <h1>{app.applicant_name}</h1>
        <dl className="facts">
          <div><dt>{t.father}</dt><dd>{app.father_name}</dd></div>
          <div><dt>{t.village}</dt><dd>{app.village}</dd></div>
          <div><dt>{t.purpose}</dt><dd>{app.purpose}</dd></div>
          <div><dt>{t.declaredIncome}</dt><dd>{fmtMoney(app.declared_income)}</dd></div>
          <div><dt>{t.mobile}</dt><dd>{app.mobile}</dd></div>
          <div><dt>{t.submitted}</dt><dd>{fmtDate(app.submitted_at)}{!closed && <span className={`due ${daysLeft < 0 ? 'late' : daysLeft <= 3 ? 'soon' : 'ok'}`}>{t.daysLeft(daysLeft)}</span>}</dd></div>
        </dl>
      </header>

      <ol className="stepper">
        {STEPS.map((s, i) => (
          <li key={s} className={closed || i < stepIdx ? 'done' : i === stepIdx ? 'current' : ''} aria-current={i === stepIdx ? 'step' : undefined}>
            <span className="step-num">{i + 1}</span>
            <span className="step-name">{t.steps[s]}</span>
            <span className="step-role">{t.roles[STEP_ROLE[s]]}</span>
          </li>
        ))}
      </ol>

      {!closed && !myTurn && <p className="with-role">{t.withRole(t.roles[STEP_ROLE[app.step]])}</p>}
      {myTurn && app.step === 'doc_check' && <DocCheckPanel {...panelProps} />}
      {myTurn && app.step === 'field_verification' && <FieldPanel {...panelProps} />}
      {myTurn && app.step === 'review' && <ReviewPanel {...panelProps} />}
      {myTurn && app.step === 'decision' && <DecisionPanel {...panelProps} />}

      {app.decision && (
        <section className="sheet">
          <h2>{t.order}</h2>
          <p className="order-text">{app.decision.order_text}</p>
        </section>
      )}
      {app.recommendation && app.step !== 'decision' && (
        <section className="sheet">
          <h2>{t.recommendation}</h2>
          <p><strong>{app.recommendation.recommend === 'approve' ? t.recommendApprove : t.recommendReject}</strong> — {app.recommendation.note}</p>
        </section>
      )}
      {app.field_report && app.step !== 'field_verification' && (
        <section className="sheet">
          <h2>{t.fieldReport}</h2>
          <SourcesTable sources={app.field_report.sources} declared={app.declared_income} />
          <p>{app.field_report.report_text}</p>
        </section>
      )}

      <section className="sheet">
        <h2>{t.documents}</h2>
        <div className="docs">
          {app.documents.map((d: any, i: number) => (
            <figure key={i} className="doc">
              <figcaption>{d.label}</figcaption>
              {d.text ? <pre>{d.text}</pre>
                : d.mime === 'application/pdf' ? <a href={`data:${d.mime};base64,${d.data}`} download={`${d.label}.pdf`}>PDF</a>
                : <img src={`data:${d.mime};base64,${d.data}`} alt={d.label} />}
            </figure>
          ))}
        </div>
        {myTurn && app.step === 'doc_check' && <UploadDocument id={app.id} onDone={reload} />}
      </section>

      <section className="sheet notesheet">
        <h2>{t.noting}</h2>
        <ol className="timeline">
          {[...app.events].reverse().map((e: any) => (
            <li key={e.id} className={`ev ${e.action}`}>
              <div className="ev-head">
                <strong>{t.actions[e.action] ?? e.action}</strong>
                <time dateTime={e.created_at}>{fmtDate(e.created_at)}</time>
              </div>
              <div className="ev-who">{e.actor_name}{e.actor_name !== t.roles[e.actor_role] && `, ${t.roles[e.actor_role]}`}</div>
              {e.note && <p className="ev-note">{e.note}</p>}
              {e.ai_outcome && <p className={`ev-ai ${e.ai_outcome}`}>{t.outcomes[e.ai_outcome]} ({t.suggests}: {t.suggestions[e.ai_suggestion] ?? e.ai_suggestion})</p>}
            </li>
          ))}
        </ol>
      </section>
    </article>
  );
}

function Stamp({ step }: { step: string }) {
  const t = useT();
  const text = step === 'approved' ? t.stampApproved : step === 'rejected' ? t.stampRejected : t.stampReturned;
  return <div className={`stamp ${step}`} aria-label={text}><span>{text}</span><small>{t.tehsil}</small></div>;
}
