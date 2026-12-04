import { GoogleGenAI, type Part } from '@google/genai';
import { q } from './db.ts';
import { searchRules } from './rag.ts';

// An officer is waiting on the other side: fail fast (45s, one retry) instead of the SDK's long default backoff.
const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 45_000, retryOptions: { attempts: 2 } } })
  : null;
export const aiEnabled = !!ai;
const MODEL = process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite';
const EMBED_MODEL = process.env.GEMINI_EMBED_MODEL ?? 'gemini-embedding-001';
// USD per 1M tokens. ponytail: static price table, read from billing export if prices vary by model mid-pilot.
const PRICE_IN = Number(process.env.PRICE_IN_PER_M ?? 0.3);
const PRICE_OUT = Number(process.env.PRICE_OUT_PER_M ?? 2.5);

export class AiUnavailable extends Error {}

const SYSTEM = `आप उत्तर प्रदेश की एक तहसील में आय प्रमाण पत्र का काम करने वाले अधिकारियों के सहायक हैं।
नियम:
- निर्णय अधिकारी लेते हैं; आप केवल सुझाव देते हैं।
- सरल हिंदी (देवनागरी) में, छोटे वाक्यों में लिखें। राशि रुपये में अंकों में लिखें।
- केवल दिए गए आवेदन, दस्तावेज़ और नियमों के आधार पर लिखें। जो जानकारी नहीं दी गई, उसे गढ़ें नहीं; अनिश्चित हों तो स्पष्ट कहें।`;

async function generate<T>(task: string, appId: number, parts: Part[], schema: object): Promise<T> {
  if (!ai) throw new AiUnavailable('GEMINI_API_KEY not set');
  const t0 = Date.now();
  let res;
  try {
    res = await ai.models.generateContent({
      model: MODEL,
      contents: [{ role: 'user', parts }],
      config: { systemInstruction: SYSTEM, responseMimeType: 'application/json', responseJsonSchema: schema, temperature: 0.2 },
    });
  } catch (e) {
    console.error(`AI ${task} failed:`, (e as Error).message); // provider detail stays in server logs
    throw new AiUnavailable(task);
  }
  const u = res.usageMetadata ?? {};
  const inTok = u.promptTokenCount ?? 0;
  const outTok = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
  await q(
    'INSERT INTO ai_calls (application_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [appId, task, MODEL, inTok, outTok, (inTok * PRICE_IN + outTok * PRICE_OUT) / 1e6, Date.now() - t0],
  );
  return JSON.parse(res.text ?? '{}') as T;
}

export async function embed(texts: string[], taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY') {
  if (!ai) return null;
  const res = await ai.models.embedContent({ model: EMBED_MODEL, contents: texts, config: { taskType, outputDimensionality: 768 } });
  return res.embeddings!.map((e) => e.values!);
}

export const sumSources = (sources: { annual_amount: number }[]) =>
  sources.reduce((s, x) => s + Math.max(0, Math.round(x.annual_amount || 0)), 0);

const str = { type: 'string' };
const strArr = { type: 'array', items: str };

function applicationText(app: any) {
  return `आवेदन संख्या: ${app.app_no}
आवेदक: ${app.applicant_name}, पिता/पति: ${app.father_name}
ग्राम: ${app.village}, प्रयोजन: ${app.purpose}
स्व-घोषित वार्षिक आय: ₹${app.declared_income}
घोषित आय स्रोत: ${app.declared_sources.map((s: any) => `${s.source} ₹${s.annual_amount}`).join('; ') || 'नहीं दिए'}`;
}

// Step 1: read every document (seeded OCR text or uploaded image/PDF) and cross-check against the form.
export async function docCheck(app: any) {
  const salaried = app.declared_sources.some((s: any) => /वेतन|salary/i.test(s.source));
  const parts: Part[] = [{ text: `${applicationText(app)}

संलग्न दस्तावेज़ नीचे हैं। हर दस्तावेज़ से नाम, पिता/पति का नाम और पता वैसा ही निकालें जैसा उसमें लिखा है (जो लिखा नहीं है उसे खाली छोड़ें), और आवेदन से मिलान करें।
आवश्यक दस्तावेज़ केवल ये हैं:
1. पहचान प्रमाण — आधार या मतदाता पहचान पत्र
2. निवास प्रमाण — राशन कार्ड, आधार या बिजली बिल (आधार दोनों के लिए मान्य है)
3. स्व-घोषणा पत्र${salaried ? '\n4. वेतन पर्ची या फॉर्म-16 (क्योंकि वेतन आय घोषित है)' : ''}
कृषि, मज़दूरी या व्यवसाय की आय का सत्यापन लेखपाल करते हैं; इसके लिए अलग दस्तावेज़ की माँग न करें।
छोटी वर्तनी भिन्नता को "minor" मानें। भिन्न व्यक्ति, किसी दस्तावेज़ में अन्य तहसील का पता, या स्व-घोषणा पत्र न होना "major" है। कोई major समस्या या आवश्यक दस्तावेज़ अनुपस्थित हो तो return_to_applicant सुझाएँ, अन्यथा forward।
suggested_note: return के लिए आवेदक को सरल हिंदी में बताएँ कि क्या लाना/सुधारना है; forward के लिए लेखपाल हेतु एक पंक्ति कि सत्यापन में क्या देखें (जैसे वर्तनी भिन्नता)।` }];
  for (const d of app.documents) {
    parts.push({ text: `\n--- दस्तावेज़: ${d.label} ---` });
    parts.push(d.data ? { inlineData: { mimeType: d.mime, data: d.data } } : { text: d.text });
  }
  return generate<{
    summary: string;
    extracted: { document: string; name: string; father_name: string; address: string }[];
    mismatches: { issue: string; severity: 'minor' | 'major' }[];
    missing_documents: string[];
    suggestion: 'forward' | 'return_to_applicant';
    suggested_note: string;
  }>('doc_check', app.id, parts, {
    type: 'object',
    properties: {
      summary: str,
      extracted: { type: 'array', items: { type: 'object', properties: { document: str, name: str, father_name: str, address: str }, required: ['document', 'name', 'father_name', 'address'] } },
      mismatches: { type: 'array', items: { type: 'object', properties: { issue: str, severity: { type: 'string', enum: ['minor', 'major'] } }, required: ['issue', 'severity'] } },
      missing_documents: strArr,
      suggestion: { type: 'string', enum: ['forward', 'return_to_applicant'] },
      suggested_note: str,
    },
    required: ['summary', 'extracted', 'mismatches', 'missing_documents', 'suggestion', 'suggested_note'],
  });
}

// Step 2: turn the Lekhpal's rough field notes (typed or dictated) into a structured report. Totals computed in code.
export async function fieldReport(app: any, notes: string) {
  const r = await generate<{ sources: { source: string; annual_amount: number; basis: string }[]; report_text: string; gaps: string[] }>(
    'field_report', app.id,
    [{ text: `${applicationText(app)}\n\nलेखपाल के स्थलीय नोट्स:\n"""${notes}"""\n\nइन नोट्स से परिवार के प्रत्येक आय स्रोत की वार्षिक राशि (₹) और उसका आधार निकालें। मासिक राशि हो तो 12 से गुणा करें। कृषि आय में रकबा/फसल का आधार लिखें। report_text औपचारिक लेखपाल आख्या की भाषा में 4-6 वाक्यों में हो। gaps में वे बातें लिखें जो आख्या के लिए आवश्यक हैं पर नोट्स में नहीं हैं (जैसे सत्यापन का आधार, परिवार के सदस्य)।` }],
    {
      type: 'object',
      properties: {
        sources: { type: 'array', items: { type: 'object', properties: { source: str, annual_amount: { type: 'number' }, basis: str }, required: ['source', 'annual_amount', 'basis'] } },
        report_text: str,
        gaps: strArr,
      },
      required: ['sources', 'report_text', 'gaps'],
    },
  );
  return { ...r, total_income: sumSources(r.sources) };
}

// Step 3: review the file against the rules (RAG) and cite which rule each red flag comes from.
export async function review(app: any) {
  const fr = app.field_report ?? {};
  const query = `लेखपाल आख्या आय स्रोत ${(fr.sources ?? []).map((s: any) => s.source).join(' ')} घोषित सत्यापित आय अंतर संस्तुति ${app.purpose}`;
  const rules = await searchRules(query, ['verification', 'income_sources', 'review', 'documents'], 5);
  const r = await generate<{ summary: string; red_flags: { issue: string; rule_id: number }[]; suggestion: 'approve' | 'reject' | 'send_back'; suggested_note: string }>(
    'review', app.id,
    [{ text: `${applicationText(app)}

लेखपाल आख्या:
${fr.report_text ?? '—'}
सत्यापित स्रोत: ${(fr.sources ?? []).map((s: any) => `${s.source} ₹${s.annual_amount} (${s.basis})`).join('; ')}
सत्यापित कुल आय: ₹${fr.total_income ?? '—'}

प्रासंगिक नियम:
${rules.map((c) => `[नियम ${c.id}] ${c.section}: ${c.content}`).join('\n')}

राजस्व निरीक्षक के लिए फ़ाइल का 3-4 वाक्य का सार दें। नियमों के आधार पर कमियाँ (red_flags) बताएँ, प्रत्येक के साथ उस नियम की संख्या (rule_id) दें जिससे वह निकलती है; कोई नियम लागू न हो तो red flag न बनाएँ। फिर approve, reject या send_back (आख्या अधूरी हो तो) सुझाएँ और suggested_note में संस्तुति का कारण लिखें। ऊपर दिए नियमों के अलावा किसी योजना की पात्रता या आय-सीमा का उल्लेख न करें; पात्रता संबंधित योजना का विभाग तय करता है।` }],
    {
      type: 'object',
      properties: {
        summary: str,
        red_flags: { type: 'array', items: { type: 'object', properties: { issue: str, rule_id: { type: 'integer' } }, required: ['issue', 'rule_id'] } },
        suggestion: { type: 'string', enum: ['approve', 'reject', 'send_back'] },
        suggested_note: str,
      },
      required: ['summary', 'red_flags', 'suggestion', 'suggested_note'],
    },
  );
  // Drop citations to rules the model wasn't shown, so every citation on screen is real.
  const ids = new Set(rules.map((c) => c.id));
  return { ...r, red_flags: r.red_flags.filter((f) => ids.has(f.rule_id)), rules };
}

// Step 4: draft the order the Tehsildar has already chosen to make. The officer edits and signs.
export async function draftOrder(app: any, decision: 'approve' | 'reject', reason: string) {
  const fr = app.field_report ?? {};
  return generate<{ order_text: string }>('draft_order', app.id, [{ text: `${applicationText(app)}
सत्यापित कुल वार्षिक आय: ₹${fr.total_income ?? '—'}
राजस्व निरीक्षक की संस्तुति: ${app.recommendation?.recommend ?? '—'} — ${app.recommendation?.note ?? ''}
तहसीलदार का निर्णय: ${decision === 'approve' ? 'प्रमाण पत्र जारी करना' : 'अस्वीकार करना'}
तहसीलदार द्वारा दिया गया कारण: ${reason || '—'}

${decision === 'approve'
  ? 'आय प्रमाण पत्र जारी करने का संक्षिप्त आदेश लिखें जिसमें आवेदक, पिता/पति, ग्राम और सत्यापित वार्षिक आय (अंकों व शब्दों में) हो।'
  : 'अस्वीकृति आदेश लिखें जो आवेदक को सरल भाषा में बताए कि आवेदन क्यों अस्वीकार हुआ, क्या सुधार करना है, और वह उपजिलाधिकारी के समक्ष अपील कर सकता है।'}
आदेश स्वयं तहसीलदार जारी कर रहे हैं, इसलिए "तहसीलदार के निर्देशानुसार" जैसे वाक्य न लिखें। आदेश 6-8 पंक्तियों का हो, हर वाक्य नई पंक्ति में। अंत में अलग पंक्ति में केवल "तहसीलदार" लिखें। तिथि न लिखें।` }],
    { type: 'object', properties: { order_text: str }, required: ['order_text'] });
}
