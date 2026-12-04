# आय प्रमाण पत्र — तहसील कार्य-पटल
**Income Certificate Desk for a UP Tehsil, in Hindi**

**Live:** https://kenpath-assignment-s0xd.onrender.com · Demo password for every account: `demo@123`

> Hosted on Render's free tier: if nobody has visited for 15 minutes, the first load takes about a minute while the server wakes up.

| Role | Username | What they do |
|---|---|---|
| तहसील ऑपरेटर (Tehsil operator) | `operator` | Checks documents |
| लेखपाल (Lekhpal, village revenue official) | `lekhpal` | Field verification |
| राजस्व निरीक्षक (Revenue Inspector) | `ri` | Reviews and recommends |
| तहसीलदार (Tehsildar) | `tehsildar` | Final decision |

The login screen has one-click buttons for each role. To follow one file end to end, sign in as each role in turn.

---

## 1. The problem and who it affects

An income certificate (आय प्रमाण पत्र) is the most requested certificate at a tehsil in Uttar Pradesh. Students need one for scholarships and school admission, families need one for welfare schemes like कन्या सुमंगला and old-age pension, and people need one for bank loans. A citizen applies at a Jan Seva Kendra (CSC) or on the e-District portal. The file then passes through four people:

```
CSC / e-District  →  Tehsil operator  →  Lekhpal  →  Revenue Inspector (RI)  →  Tehsildar
                     document check      field visit  recommendation             decision + digital signature
```

The rule is 15 days. In practice files are slow and get bounced around:

- **Document mismatches are found late.** A spelling difference between the Aadhaar and the form, a missing self-declaration (स्व-घोषणा पत्र), or an address in another tehsil is often caught only by the RI or Tehsildar, a week in. The citizen then makes another trip.
- **The Lekhpal's report is the slowest step.** One Lekhpal covers several villages. The field notes are rough (rough land area, crops, "son works in Delhi") and have to be turned into a formal report (आख्या) with an income figure for each source and how it was verified. Arithmetic and missing details ("on what basis did you estimate farm income?") cause files to be sent back.
- **Senior officers re-read everything.** The RI and Tehsildar have no summary. They read the whole file to find the two things that matter: whether the verified income matches the declared income, and whether the report says how it was verified.
- **Rejection orders are vague.** "Rejected" with no clear reason leads to repeat applications and appeals.

**Who it affects:** citizens, often first-generation students and rural families, who lose days of wages on repeat trips; Lekhpals, who are the most overloaded field officials; and Tehsildars, who are accountable for the deadline.

## 2. What the app does

A mobile-first web app in Hindi (with an English toggle) for the four tehsil roles. It has one workflow with four steps, and each step belongs to one role.

| # | Step | Role | What the worker does | Possible actions |
|---|---|---|---|---|
| 1 | दस्तावेज़ जाँच (Document check) | Operator | Checks the attached documents; can photograph and attach more | **Forward** to Lekhpal · **Return** to applicant (note required) |
| 2 | स्थलीय सत्यापन (Field verification) | Lekhpal | Types or **dictates in Hindi** the field notes, then fills or edits the table of income sources and the report | **Submit report** |
| 3 | संस्तुति (Recommendation) | Revenue Inspector | Reviews the report against the rules | **Recommend** approve or reject (with a reason) · **Send back** to Lekhpal |
| 4 | निर्णय (Decision) | Tehsildar | Chooses the decision, then edits the order text | **Approve** (issue) · **Reject** · **Send back** for re-verification |

**Dashboard: what needs attention first.** Each officer opens to *their own queue*. Files are sorted by deadline: overdue files have a red edge, files due within 3 days are amber. Flags show AI-found problems and files that were sent back. At the top is an impact panel: pending, overdue, average days to decision, rework rate, AI acceptance and AI cost.

**History (नोटशीट).** Every action writes one row to an append-only `events` table: who, role, when, from step → to step, and their note. It also records **what the AI suggested and whether the officer accepted it, edited it or decided differently**. The history is styled after the paper noting sheet officers already use.

**The officer always makes the final call.** The AI never moves a file. Every AI output is editable, marked "AI सुझाव — अंतिम निर्णय आपका है" ("AI suggestion — the final call is yours"), and optional: with no API key the whole workflow still works by hand. Final approval or rejection asks for confirmation, and rejecting or returning a file requires a written reason (enforced on the server).

## 3. Where AI helps, and why there

AI is used only where it removes real reading or writing work at a step. It is not used for the decision itself.

| Step | AI does | Why it helps here | What the AI is *not* allowed to do |
|---|---|---|---|
| 1. Document check | Gemini reads every document (seeded OCR text, or an uploaded **photo or PDF**), extracts name, father's name and address, cross-checks them against the form, and grades mismatches as *minor* (spelling) or *major* (different person, other tehsil, missing self-declaration). It suggests forward or return and drafts the return note for the citizen. | Catches problems on day 1 instead of day 7, while the citizen is still reachable. Each rejection that doesn't happen saves a repeat trip. | Return the file by itself |
| 2. Field verification | Turns rough Hindi notes (typed, or dictated with the browser's `hi-IN` speech recognition) into an **editable** income-sources table plus a formal report, and lists what the report is missing ("basis of farm income not stated"). | The Lekhpal is in the field on a phone; writing the formal report is the slowest part of the file. | Calculate the total. **The total income is always summed in code**, never by the model, and is shown against the declared income with a warning above 20% difference. |
| 3. RI review | Uses **RAG over the rules** (`docs/rules-hi.md`) to produce a 3–4 line summary of the file and a list of problems, **each linked to the rule it comes from**. The officer can expand the citation to read the rule. It then suggests approve, reject or send back. | The RI checks a file against rules they otherwise keep in their head. Citations make the suggestion checkable rather than something to trust blindly. Citations to rules the model wasn't shown are removed on the server. | Recommend without a rule to point to |
| 4. Tehsildar | **After** the Tehsildar picks approve or reject, drafts the order in plain Hindi for that decision. A rejection order explains what to fix and mentions the right to appeal to the SDM. | Clear rejection reasons reduce repeat applications and appeals. | Decide. The decision comes first and the AI only writes it up. |

**Deliberately not done with AI:** ranking the queue (a plain deadline sort is predictable and easy to explain), deciding anything, and arithmetic.

## 4. Measuring impact

The app records the data needed for evaluation; it isn't added afterwards. `GET /api/metrics` and the dashboard panel compute these from the `events` and `ai_calls` tables:

| Metric | What it tells us | Source |
|---|---|---|
| **Days to decision** and **% overdue** (15-day rule) | The outcome the citizen feels | `applications.submitted_at` → last event |
| **Average hours in each step** | *Where* time goes (we expect field verification to dominate) | Time between consecutive events per file |
| **Rework rate**: % of files returned or sent back at least once | Proxy for repeat citizen trips and report quality | `events.action` |
| **AI acceptance**: accepted as is / edited / overridden, per step | Whether the AI is useful or just ignored, and *which step* it fails at | `events.ai_outcome`, computed on the server by comparing the final action and text with the cached AI suggestion |
| **AI cost per file**, cache hit rate, latency | Whether it is cheap enough to roll out statewide | `ai_calls` (tokens × price) |

**Pilot design:** run in one tehsil for 6–8 weeks against a **comparison tehsil** in the same district (same season and same scheme deadlines), or as a before/after on the same tehsil using its e-District history as the baseline.

**Main hypotheses:**
- Step 1 AI cuts later-stage returns for document reasons (rework rate down).
- Step 2 AI cuts Lekhpal step time, the biggest time share.
- Together they cut the overdue rate.

**Guardrails:**
- If the override rate at a step goes above about 30%, the AI at that step is wrong often enough to cost time. Fix the prompt or rules, or switch it off for that step.
- If the acceptance rate is close to 100% while rework goes *up*, officers are rubber-stamping. Review a sample of those files by hand.

**Why I think it will work:**
- The AI is placed where the work is reading or writing (document cross-checks, turning notes into a report, rule lookups, order drafting), which LLMs do reliably. Judgement and arithmetic stay with the officer and the code.
- Every output is editable and the officer can see the source.
- It works without AI, so adoption doesn't depend on trusting it on day 1.

## 5. Main technical decisions

- **One TypeScript service (Express API + React/Vite UI), one database (Postgres + pgvector).** One deployable, one language. The API serves the built UI. Small enough for one person to understand in an afternoon, which matters for government IT teams that inherit the code.
- **The workflow is a pure state machine** (`src/server/workflow.ts`). Every allowed (step, role, action) is in one table. The API cannot move a file any other way. Unit tested (`npm test`).
- **Actions run in a transaction with a row lock** (`SELECT … FOR UPDATE`), so two officers clicking at once cannot double-move a file. The audit `events` table is append-only.
- **JWT auth with role-based access.** The role in the token must own the current step, both for actions and for AI calls (enforced on the server, not only hidden in the UI). Passwords are hashed with bcrypt.
- **RAG with hybrid search in Postgres.** Rule sections are chunked (one per heading) with a `topic` field used to filter results by subject. Search combines a keyword search (`tsvector`, with a small Hindi stopword list because Postgres has no Hindi dictionary) and **vector search** (pgvector, `gemini-embedding-001`, 768 dimensions), merged with **Reciprocal Rank Fusion**. If no key is set it falls back to keyword-only search. I didn't add a separate vector database: for tens of rule chunks, pgvector in the existing Postgres means one less service, and the same idea (topic filters + hybrid search) carries over to Qdrant if the corpus grows to all revenue rules.
- **RAG evaluation:** `npm run eval:rag` runs 15 labelled officer questions, deliberately phrased in everyday words (खेती instead of कृषि, नामंज़ूर instead of अस्वीकृत), and reports hit@1, hit@3 and MRR:

  | Mode | hit@1 | hit@3 | MRR |
  |---|---|---|---|
  | Keyword only | 0.67 | 0.87 | 0.76 |
  | Hybrid (keyword + vector, RRF) | **0.80** | 0.87 | **0.85** |

- **LLM cost control:**
  - `gemini-3.5-flash-lite` (about 1–2s per call). I tried the larger `gemini-3.8-flash`, but it returned overload (503) errors and the SDK's default retries made requests hang for minutes. So calls now have a 45s timeout and one retry, and the model is an env var.
  - Structured JSON output (`responseJsonSchema`), so no retries for parsing.
  - Temperature 0.2.
  - **Each AI result is cached per file + task + input hash**, so reopening a file never pays twice; cache hits are logged.
  - Every call's tokens, cost and latency are logged to `ai_calls`.
  - Model and prices are env vars.
- **Hindi-first UI.** All officer-facing text is Hindi; English is a toggle. Fonts: Mukta (easy to read on cheap phones) for the interface, Tiro Devanagari Hindi for official order text. Touch targets are 48px and layouts are single-column on phones. The look comes from the office itself: the file cover (with the application number on the tab), the noting sheet with its red margin line, and violet rubber-stamp ink for decisions.
- **Not built (on purpose), and where it would go:**
  - OAuth/OIDC: plug the state's SSO (e.g. Jan Aadhaar or e-District login) into `auth.ts` instead of passwords.
  - Object storage for scanned documents: they are stored as base64 in JSONB for now, marked with a `ponytail:` comment.
  - One Lekhpal per halka (revenue circle): today all files go to one demo Lekhpal.
  - Offline mode for field visits.
  - Kubernetes: a single container is enough at tehsil scale.

**Honest limits:**
- `docs/rules-hi.md` is a **plain-language summary** of the UP e-District process written for this demo, not the text of an official government order. Production would load the actual orders.
- All applicants are synthetic.
- The 15-day deadline is configurable (`SLA_DAYS`).

## 6. Run locally

Requirements: Node 22+, Docker.

```bash
cp .env.example .env            # add GEMINI_API_KEY (free at aistudio.google.com) to turn on AI
npm install
docker compose up -d db         # Postgres 16 + pgvector
npm run dev                     # API :3001 + UI :5173. First boot creates tables, seeds demo data, indexes rules
```

Open http://localhost:5173 and use the demo buttons.

```bash
npm test                        # workflow state machine + income totals
npm run eval:rag                # retrieval quality (keyword-only without a key, hybrid with one)
npm run typecheck
docker compose --profile full up --build   # production-like: app + db in containers on :3001
```

**Deploy (as hosted):** Render web service from the `Dockerfile` + Neon Postgres (pgvector is built in). Env vars: `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`.

## Code map

```
src/server/workflow.ts   steps, roles, allowed transitions (pure)      + workflow.test.ts
src/server/index.ts      REST API, transactional actions, AI caching, metrics
src/server/ai.ts         Gemini calls for each step (JSON schemas, cost logging)
src/server/rag.ts        rule chunking, hybrid search (tsvector + pgvector, RRF)
src/server/rag-eval.ts   retrieval evaluation
src/server/seed.ts       demo officers and applicants at every step
src/web/                 React UI: Dashboard, Application (file view + note sheet), steps.tsx (one panel per step), i18n.ts (hi/en)
docs/rules-hi.md         rule corpus used for RAG
```
