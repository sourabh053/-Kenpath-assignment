import pg from 'pg';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/aay',
});

export const q = <T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []) =>
  pool.query<T>(text, params).then((r) => r.rows);

// Idempotent schema; runs on every boot. ponytail: no migration tool, add one when the schema starts changing after go-live.
export async function migrate() {
  await pool.query(`
    CREATE EXTENSION IF NOT EXISTS vector;

    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('operator','lekhpal','ri','tehsildar'))
    );

    CREATE TABLE IF NOT EXISTS applications (
      id SERIAL PRIMARY KEY,
      app_no TEXT UNIQUE NOT NULL,
      applicant_name TEXT NOT NULL,
      father_name TEXT NOT NULL,
      village TEXT NOT NULL,
      mobile TEXT NOT NULL,
      purpose TEXT NOT NULL,
      declared_income INTEGER NOT NULL,
      declared_sources JSONB NOT NULL DEFAULT '[]',
      documents JSONB NOT NULL DEFAULT '[]',
      step TEXT NOT NULL DEFAULT 'doc_check',
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      due_at TIMESTAMPTZ NOT NULL,
      field_report JSONB,
      recommendation JSONB,
      decision JSONB,
      ai JSONB NOT NULL DEFAULT '{}'
    );

    -- Append-only audit trail. Never UPDATE or DELETE rows here.
    CREATE TABLE IF NOT EXISTS events (
      id SERIAL PRIMARY KEY,
      application_id INTEGER NOT NULL REFERENCES applications(id),
      actor_id INTEGER REFERENCES users(id),
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      from_step TEXT,
      to_step TEXT,
      note TEXT,
      ai_suggestion TEXT,
      ai_outcome TEXT CHECK (ai_outcome IN ('accepted','edited','overridden')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS ai_calls (
      id SERIAL PRIMARY KEY,
      application_id INTEGER REFERENCES applications(id),
      task TEXT NOT NULL,
      model TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd NUMERIC(10,6) NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL,
      cached BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS rule_chunks (
      id SERIAL PRIMARY KEY,
      source TEXT NOT NULL,
      section TEXT NOT NULL,
      topic TEXT NOT NULL,
      content TEXT NOT NULL,
      tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', section || ' ' || content)) STORED,
      embedding vector(768)
    );
    CREATE INDEX IF NOT EXISTS rule_chunks_tsv ON rule_chunks USING gin(tsv);
    CREATE INDEX IF NOT EXISTS events_app ON events(application_id);
  `);
}
