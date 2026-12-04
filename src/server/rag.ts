import { readFile } from 'node:fs/promises';
import { q } from './db.ts';
import { embed } from './ai.ts';

export type Chunk = { id: number; section: string; topic: string; content: string; score: number };

// One chunk per "## [topic] heading" section. Sections are short enough that further splitting only hurts recall.
export function parseRules(md: string) {
  return md.split(/^## /m).slice(1).map((block) => {
    const [head, ...body] = block.split('\n');
    const m = head.match(/^\[(\w+)\]\s*(.+)$/);
    if (!m) throw new Error(`Bad section heading: ${head}`);
    return { topic: m[1], section: m[2].trim(), content: body.join(' ').replace(/\s+/g, ' ').trim() };
  });
}

export async function ingestRules(path = new URL('../../docs/rules-hi.md', import.meta.url)) {
  const chunks = parseRules(await readFile(path, 'utf8'));
  const vectors = await embed(chunks.map((c) => `${c.section}\n${c.content}`), 'RETRIEVAL_DOCUMENT');
  await q('DELETE FROM rule_chunks');
  for (const [i, c] of chunks.entries()) {
    await q('INSERT INTO rule_chunks (source, section, topic, content, embedding) VALUES ($1,$2,$3,$4,$5)', [
      'rules-hi.md', c.section, c.topic, c.content, vectors ? `[${vectors[i].join(',')}]` : null,
    ]);
  }
  return { chunks: chunks.length, embedded: !!vectors };
}

// Postgres has no Hindi dictionary, so the 'simple' config keeps every word; drop the commonest ones from queries.
const STOPWORDS = new Set('का की के को में से है हैं और या पर भी तो ही कि कैसे करें करना कहाँ क्या क्यों जो यह वह एक लिए गया गई'.split(' '));

// Hybrid search: keyword (tsvector) + semantic (pgvector), fused with Reciprocal Rank Fusion.
// Falls back to keyword-only when no embedding key is configured.
export async function searchRules(query: string, topics?: string[], k = 4): Promise<Chunk[]> {
  const words = query.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const tsQuery = [...new Set(words)].filter((w) => w.length > 1 && !STOPWORDS.has(w)).join(' | ') || 'x';
  const [vec] = (await embed([query], 'RETRIEVAL_QUERY')) ?? [null];
  return q<Chunk>(
    `WITH kw AS (
       SELECT id, row_number() OVER (ORDER BY ts_rank(tsv, query) DESC) AS r
       FROM rule_chunks, to_tsquery('simple', $1) query
       WHERE tsv @@ query AND ($3::text[] IS NULL OR topic = ANY($3))
       ORDER BY r LIMIT 20),
     vec AS (
       SELECT id, row_number() OVER (ORDER BY embedding <=> $2::vector) AS r
       FROM rule_chunks
       WHERE $2::vector IS NOT NULL AND embedding IS NOT NULL AND ($3::text[] IS NULL OR topic = ANY($3))
       ORDER BY r LIMIT 20)
     SELECT c.id, c.section, c.topic, c.content,
            COALESCE(1.0/(60+kw.r), 0) + COALESCE(1.0/(60+vec.r), 0) AS score
     FROM rule_chunks c LEFT JOIN kw ON kw.id = c.id LEFT JOIN vec ON vec.id = c.id
     WHERE kw.id IS NOT NULL OR vec.id IS NOT NULL
     ORDER BY score DESC LIMIT $4`,
    [tsQuery, vec ? `[${vec.join(',')}]` : null, topics ?? null, k],
  );
}
