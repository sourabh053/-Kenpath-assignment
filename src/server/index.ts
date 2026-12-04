import express, { type Request, type Response, type NextFunction } from 'express';
import { createHash } from 'node:crypto';
import { pool, q, migrate } from './db.ts';
import { login, requireAuth, type AuthUser } from './auth.ts';
import { transition, STEP_ROLE, SLA_DAYS, WorkflowError, type Action, type Step } from './workflow.ts';
import { AiUnavailable, aiEnabled, docCheck, fieldReport, review, draftOrder, sumSources } from './ai.ts';
import { ingestRules } from './rag.ts';
import { seed } from './seed.ts';

const app = express();
app.use(express.json({ limit: '8mb' }));

const user = (res: Response) => res.locals.user as AuthUser;
const bad = (msg: string) => new WorkflowError(msg);

app.post('/api/login', async (req, res) => {
  const r = await login(String(req.body.username ?? ''), String(req.body.password ?? ''));
  r ? res.json({ ...r, aiEnabled }) : res.status(401).json({ error: 'invalid_credentials' });
});

app.use('/api', requireAuth);

app.get('/api/applications', async (req, res) => {
  const rows = await q(`
    SELECT a.id, a.app_no, a.applicant_name, a.father_name, a.village, a.purpose, a.declared_income, a.step,
           a.submitted_at, a.due_at,
           ceil(extract(epoch FROM a.due_at - now()) / 86400)::int AS days_left,
           COALESCE(jsonb_array_length(a.ai->'review'->'result'->'red_flags'), 0)
             + (SELECT count(*) FROM jsonb_array_elements(COALESCE(a.ai->'doc_check'->'result'->'mismatches', '[]')) m WHERE m->>'severity' = 'major')
             AS ai_flags,
           (SELECT action FROM events e WHERE e.application_id = a.id ORDER BY id DESC LIMIT 1) = 'send_back' AS sent_back
    FROM applications a
    ORDER BY (a.step IN ('approved','rejected','returned_to_applicant')), a.due_at`);
  res.json(rows);
});

async function loadApp(id: unknown) {
  const [a] = await q('SELECT * FROM applications WHERE id = $1', [Number(id)]);
  if (!a) throw Object.assign(new Error('not found'), { status: 404 });
  return a;
}

app.get('/api/applications/:id', async (req, res) => {
  const a = await loadApp(req.params.id);
  const events = await q('SELECT * FROM events WHERE application_id = $1 ORDER BY created_at, id', [a.id]);
  res.json({ ...a, events, aiEnabled });
});

function assertActor(a: any, u: AuthUser) {
  if (STEP_ROLE[a.step as Step] !== u.role) throw bad(`Role ${u.role} cannot act on step ${a.step}`);
}

// Operator attaches a scanned document (image/PDF) at the document-check step.
app.post('/api/applications/:id/documents', async (req, res) => {
  const a = await loadApp(req.params.id);
  assertActor(a, user(res));
  const { label, mime, data } = req.body;
  if (!label || !/^(image\/(png|jpeg|webp)|application\/pdf)$/.test(mime) || typeof data !== 'string') throw bad('label, mime (png/jpeg/webp/pdf) and base64 data required');
  // ponytail: documents stored inline as base64 in JSONB; move to object storage (S3) before real volumes.
  await q(`UPDATE applications SET documents = documents || $2::jsonb WHERE id = $1`, [a.id, JSON.stringify([{ label, mime, data }])]);
  res.json({ ok: true });
});

const AI_TASK_STEP: Record<string, Step> = { doc_check: 'doc_check', field_report: 'field_verification', review: 'review', draft_order: 'decision' };

// AI assistance. Results are cached per application+task+input, so re-opening a file never pays twice.
app.post('/api/applications/:id/ai/:task', async (req, res) => {
  const a = await loadApp(req.params.id);
  const task = String(req.params.task);
  if (AI_TASK_STEP[task] !== a.step) throw bad(`AI task ${task} not available at step ${a.step}`);
  assertActor(a, user(res));
  const { notes = '', decision = 'approve', reason = '', force = false } = req.body;
  const input = { task, docs: a.documents.length, field_report: a.field_report, recommendation: a.recommendation, notes, decision, reason };
  const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const hit = a.ai[task];
  if (hit?.hash === hash && !force) {
    await q(`INSERT INTO ai_calls (application_id, task, model, latency_ms, cached) VALUES ($1,$2,'cache',0,true)`, [a.id, task]);
    return res.json(hit);
  }
  if (task === 'field_report' && !String(notes).trim()) throw bad('notes required');
  const result =
    task === 'doc_check' ? await docCheck(a)
    : task === 'field_report' ? await fieldReport(a, notes)
    : task === 'review' ? await review(a)
    : await draftOrder(a, decision, reason);
  const entry = { hash, result, decision, at: new Date().toISOString() };
  await q(`UPDATE applications SET ai = jsonb_set(ai, $2, $3::jsonb) WHERE id = $1`, [a.id, `{${task}}`, JSON.stringify(entry)]);
  res.json(entry);
});

// How the officer's final call compared with what the AI suggested. This is the core impact metric.
function aiOutcome(a: any, action: Action, body: any): { suggestion: string; outcome: string } | null {
  const same = (x: unknown, y: unknown) => String(x ?? '').trim() === String(y ?? '').trim();
  if (a.step === 'doc_check' && a.ai.doc_check) {
    const r = a.ai.doc_check.result;
    if (r.suggestion !== action) return { suggestion: r.suggestion, outcome: 'overridden' };
    return { suggestion: r.suggestion, outcome: action === 'forward' || same(body.note, r.suggested_note) ? 'accepted' : 'edited' };
  }
  if (a.step === 'field_verification' && a.ai.field_report) {
    const r = a.ai.field_report.result;
    const unchanged = same(body.field_report?.report_text, r.report_text) && sumSources(body.field_report?.sources ?? []) === r.total_income;
    return { suggestion: 'report', outcome: unchanged ? 'accepted' : 'edited' };
  }
  if (a.step === 'review' && a.ai.review) {
    const r = a.ai.review.result;
    const actual = action === 'send_back' ? 'send_back' : body.recommend;
    if (r.suggestion !== actual) return { suggestion: r.suggestion, outcome: 'overridden' };
    return { suggestion: r.suggestion, outcome: same(body.note, r.suggested_note) ? 'accepted' : 'edited' };
  }
  if (a.step === 'decision' && a.ai.draft_order && action !== 'send_back') {
    const d = a.ai.draft_order;
    if (d.decision !== action) return { suggestion: d.decision, outcome: 'overridden' };
    return { suggestion: d.decision, outcome: same(body.order_text, d.result.order_text) ? 'accepted' : 'edited' };
  }
  return null;
}

app.post('/api/applications/:id/action', async (req, res) => {
  const u = user(res);
  const { action, note = '' } = req.body as { action: Action; note?: string };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Row lock: two officers clicking at once cannot both move the file.
    const { rows: [a] } = await client.query('SELECT * FROM applications WHERE id = $1 FOR UPDATE', [Number(req.params.id)]);
    if (!a) throw Object.assign(new Error('not found'), { status: 404 });
    const next = transition(a.step, action, u.role, note);
    const set: Record<string, unknown> = {};

    if (action === 'submit_report') {
      const fr = req.body.field_report;
      if (!fr?.report_text?.trim() || !Array.isArray(fr.sources) || !fr.sources.length) throw bad('field_report with report_text and sources required');
      const sources = fr.sources.map((s: any) => ({ source: String(s.source), annual_amount: Math.round(Number(s.annual_amount) || 0), basis: String(s.basis ?? '') }));
      set.field_report = { report_text: fr.report_text, sources, total_income: sumSources(sources), verified_on: new Date().toISOString() };
    }
    if (action === 'recommend') {
      if (!['approve', 'reject'].includes(req.body.recommend) || !note.trim()) throw bad('recommend (approve|reject) and note required');
      set.recommendation = { recommend: req.body.recommend, note };
    }
    if (action === 'approve' || action === 'reject') {
      if (!req.body.order_text?.trim()) throw bad('order_text required');
      set.decision = { decision: action, order_text: req.body.order_text, note };
    }

    const ai = aiOutcome(a, action, req.body);
    const cols = Object.keys(set);
    await client.query(
      `UPDATE applications SET step = $2${cols.map((c, i) => `, ${c} = $${i + 3}`).join('')} WHERE id = $1`,
      [a.id, next, ...cols.map((c) => JSON.stringify(set[c]))],
    );
    await client.query(
      `INSERT INTO events (application_id, actor_id, actor_name, actor_role, action, from_step, to_step, note, ai_suggestion, ai_outcome)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [a.id, u.id, u.name, u.role, action, a.step, next, note || null, ai?.suggestion ?? null, ai?.outcome ?? null],
    );
    await client.query('COMMIT');
    res.json({ step: next });
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
});

app.get('/api/metrics', async (_req, res) => {
  const [[overview], stepHours, aiOutcomes, [aiCost]] = await Promise.all([
    q(`SELECT
         count(*) FILTER (WHERE step IN ('doc_check','field_verification','review','decision')) AS open,
         count(*) FILTER (WHERE step IN ('doc_check','field_verification','review','decision') AND due_at < now()) AS overdue,
         count(*) FILTER (WHERE step IN ('approved','rejected','returned_to_applicant')) AS closed,
         round(100.0 * count(*) FILTER (WHERE id IN (SELECT application_id FROM events WHERE action IN ('send_back','return_to_applicant')))
               / NULLIF(count(*) FILTER (WHERE id IN (SELECT application_id FROM events WHERE from_step IS NOT NULL)), 0), 0) AS rework_pct,
         round(avg(extract(epoch FROM (SELECT max(created_at) FROM events e WHERE e.application_id = a.id) - submitted_at) / 86400)
               FILTER (WHERE step IN ('approved','rejected')), 1) AS avg_days_to_decision
       FROM applications a`),
    q(`SELECT from_step AS step, round(avg(extract(epoch FROM created_at - prev) / 3600)::numeric, 1) AS avg_hours, count(*) AS n
       FROM (SELECT from_step, created_at, lag(created_at) OVER (PARTITION BY application_id ORDER BY created_at, id) AS prev FROM events) e
       WHERE from_step IS NOT NULL AND prev IS NOT NULL GROUP BY from_step`),
    q(`SELECT from_step AS step, ai_outcome AS outcome, count(*)::int AS n FROM events WHERE ai_outcome IS NOT NULL GROUP BY 1, 2`),
    q(`SELECT count(*) FILTER (WHERE NOT cached)::int AS calls, count(*) FILTER (WHERE cached)::int AS cache_hits,
              COALESCE(sum(cost_usd), 0)::float AS cost_usd, count(DISTINCT application_id) FILTER (WHERE NOT cached)::int AS files, COALESCE(round(avg(latency_ms) FILTER (WHERE NOT cached)), 0)::int AS avg_latency_ms
       FROM ai_calls`),
  ]);
  // Billed in USD (stored as-is); shown in INR. ponytail: fixed rate from env, fetch a live rate only if finance needs exact figures.
  res.json({ overview, stepHours, aiOutcomes, aiCost, usdInr: Number(process.env.USD_INR ?? 88), slaDays: SLA_DAYS });
});

app.use(express.static('dist'));
app.get('/{*path}', (_req, res) => res.sendFile('index.html', { root: 'dist' }));

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof WorkflowError) return res.status(400).json({ error: err.message });
  if (err instanceof AiUnavailable) return res.status(503).json({ error: 'ai_unavailable' });
  if (err.status) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'internal_error' });
});

await migrate();
if (!(await q('SELECT 1 FROM users LIMIT 1')).length) await seed();
// (Re)index rules on first boot, or once an API key appears and chunks still lack embeddings.
const indexed = await q(`SELECT 1 FROM rule_chunks WHERE ${aiEnabled ? 'embedding IS NOT NULL' : 'true'} LIMIT 1`);
if (!indexed.length) console.log('rules:', await ingestRules());
const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => console.log(`API on :${port} (AI ${aiEnabled ? 'on' : 'off: set GEMINI_API_KEY'})`));
