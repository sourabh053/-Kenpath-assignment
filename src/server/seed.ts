// Demo data: synthetic applicants at every step, including deliberate document problems for the AI to catch.
import bcrypt from 'bcryptjs';
import { pathToFileURL } from 'node:url';
import { pool, q, migrate } from './db.ts';
import { sumSources } from './ai.ts';
import { SLA_DAYS } from './workflow.ts';

export const DEMO_PASSWORD = 'demo@123';
const USERS = [
  ['operator', 'रीना वर्मा', 'operator'],
  ['lekhpal', 'सुरेश यादव', 'lekhpal'],
  ['ri', 'मनोज तिवारी', 'ri'],
  ['tehsildar', 'अंजलि सिंह', 'tehsildar'],
] as const;

const TEHSIL = 'तहसील सदर, ज़िला बाराबंकी, उत्तर प्रदेश';
type Issue = 'none' | 'spelling' | 'other_tehsil' | 'no_declaration';
type Src = { source: string; annual_amount: number; basis?: string };
type Spec = { name: string; father: string; village: string; purpose: string; declared: Src[]; step: string; age: number; issue?: Issue; verified?: Src[] };

const S = (source: string, annual_amount: number, basis = ''): Src => ({ source, annual_amount, basis });

const SPECS: Spec[] = [
  { name: 'पूजा देवी', father: 'राम प्रसाद', village: 'रामपुर', purpose: 'छात्रवृत्ति', declared: [S('कृषि', 48000)], step: 'doc_check', age: 1 },
  { name: 'अमित कुमार', father: 'शिव शंकर', village: 'सिहाली', purpose: 'विद्यालय प्रवेश', declared: [S('मज़दूरी', 72000)], step: 'doc_check', age: 3, issue: 'spelling' },
  { name: 'सलमा बानो', father: 'अब्दुल रहीम', village: 'मुबारकपुर', purpose: 'कन्या सुमंगला योजना', declared: [S('दर्ज़ी का काम', 60000)], step: 'doc_check', age: 6, issue: 'no_declaration' },
  { name: 'राजेश पाल', father: 'हरि पाल', village: 'बड़ागाँव', purpose: 'बैंक ऋण', declared: [S('दुकान', 90000), S('कृषि', 30000)], step: 'doc_check', age: 13, issue: 'other_tehsil' },
  { name: 'सुनीता मौर्य', father: 'दिनेश मौर्य', village: 'देवा', purpose: 'छात्रवृत्ति', declared: [S('ई-रिक्शा', 84000)], step: 'doc_check', age: 0 },
  { name: 'मोहम्मद आरिफ़', father: 'मोहम्मद यूनुस', village: 'हरख', purpose: 'विद्यालय प्रवेश', declared: [S('मज़दूरी', 66000)], step: 'doc_check', age: 16 },
  { name: 'कमला देवी', father: 'स्व. रामलाल', village: 'कुर्सी', purpose: 'वृद्धावस्था पेंशन', declared: [S('मज़दूरी', 24000)], step: 'doc_check', age: 2 },
  { name: 'विकास शुक्ला', father: 'प्रमोद शुक्ला', village: 'सफ़दरगंज', purpose: 'छात्रवृत्ति', declared: [S('वेतन (निजी विद्यालय)', 96000)], step: 'field_verification', age: 5 },
  { name: 'रुखसाना', father: 'इरफ़ान अली', village: 'मुबारकपुर', purpose: 'कन्या सुमंगला योजना', declared: [S('मज़दूरी', 54000)], step: 'field_verification', age: 9 },
  { name: 'गीता रावत', father: 'महेश रावत', village: 'रामपुर', purpose: 'विद्यालय प्रवेश', declared: [S('कृषि', 36000), S('पशुपालन', 18000)], step: 'field_verification', age: 14 },
  { name: 'संजय निषाद', father: 'बाबूलाल निषाद', village: 'देवा', purpose: 'बैंक ऋण', declared: [S('मछली पालन', 70000)], step: 'field_verification', age: 4 },
  { name: 'प्रियंका यादव', father: 'राजेंद्र यादव', village: 'सिहाली', purpose: 'छात्रवृत्ति', declared: [S('कृषि', 60000)], step: 'review', age: 8,
    verified: [S('कृषि', 84000, 'खतौनी: 0.62 हेक्टेयर, गेहूँ-धान, ₹14,000 प्रति बीघा शुद्ध'), S('दूध बिक्री', 36000, 'दो भैंस, पड़ोसियों के कथन')] },
  { name: 'रामनरेश वर्मा', father: 'छोटेलाल वर्मा', village: 'हरख', purpose: 'वृद्धावस्था पेंशन', declared: [S('मज़दूरी', 30000)], step: 'review', age: 11,
    verified: [S('मज़दूरी', 30000, 'ग्राम प्रधान व पड़ोसियों के कथन')] },
  { name: 'नेहा सिंह', father: 'अजय सिंह', village: 'बड़ागाँव', purpose: 'छात्रवृत्ति', declared: [S('वेतन', 120000)], step: 'review', age: 17,
    verified: [S('वेतन', 126000, 'वेतन पर्ची ₹10,500 मासिक')] },
  { name: 'दीपक कुमार', father: 'सत्यप्रकाश', village: 'कुर्सी', purpose: 'विद्यालय प्रवेश', declared: [S('दुकान', 80000)], step: 'decision', age: 10,
    verified: [S('किराना दुकान', 84000, 'स्थलीय निरीक्षण, ₹7,000 मासिक अनुमान')] },
  { name: 'शबनम', father: 'जावेद ख़ान', village: 'मुबारकपुर', purpose: 'कन्या सुमंगला योजना', declared: [S('मज़दूरी', 45000)], step: 'decision', age: 15,
    verified: [S('मज़दूरी', 48000, 'पड़ोसियों के कथन'), S('बकरी पालन', 12000, 'चार बकरियाँ')] },
  { name: 'अनिल गौतम', father: 'राम आसरे', village: 'देवा', purpose: 'बैंक ऋण', declared: [S('कृषि', 40000)], step: 'approved', age: 12,
    verified: [S('कृषि', 42000, 'खतौनी: 0.4 हेक्टेयर')] },
  { name: 'मीना कुमारी', father: 'विजय कुमार', village: 'रामपुर', purpose: 'छात्रवृत्ति', declared: [S('मज़दूरी', 36000)], step: 'rejected', age: 14,
    verified: [S('वेतन (सरकारी)', 420000, 'पिता सिंचाई विभाग में कार्यरत, वेतन पर्ची')] },
  { name: 'सोनू', father: 'पप्पू', village: 'सिहाली', purpose: 'विद्यालय प्रवेश', declared: [S('मज़दूरी', 50000)], step: 'returned_to_applicant', age: 7, issue: 'no_declaration' },
];

function documents(s: Spec) {
  const total = sumSources(s.declared);
  const nameOnId = s.issue === 'spelling' ? s.name.replace('कुमार', 'कुमारी') : s.name;
  const addr = s.issue === 'other_tehsil' ? `ग्राम ${s.village}, तहसील फ़तेहपुर, ज़िला बाराबंकी, उ.प्र.` : `ग्राम ${s.village}, ${TEHSIL}`;
  const docs = [
    { label: 'आधार कार्ड', text: `भारत सरकार — आधार\nनाम: ${nameOnId}\nपिता: ${s.father}\nपता: ${addr}\nआधार संख्या: XXXX XXXX ${1000 + s.name.length * 37}` },
    { label: 'राशन कार्ड', text: `राशन कार्ड (पात्र गृहस्थी)\nमुखिया: ${s.father}\nसदस्य: ${s.father}, ${s.name}\nपता: ग्राम ${s.village}, ${TEHSIL}` },
  ];
  if (s.issue !== 'no_declaration') {
    docs.push({ label: 'स्व-घोषणा पत्र', text: `स्व-घोषणा पत्र\nमैं ${s.name}, पुत्र/पुत्री/पत्नी ${s.father}, निवासी ग्राम ${s.village}, घोषणा करता/करती हूँ कि मेरे परिवार की सभी स्रोतों से वार्षिक आय ₹${total} है।\nस्रोत: ${s.declared.map((d) => `${d.source} ₹${d.annual_amount}`).join(', ')}\nहस्ताक्षर: ${s.name}` });
  }
  return docs;
}

const ORDER = ['doc_check', 'field_verification', 'review', 'decision'];
const day = 86400_000;

export async function seed() {
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const users: Record<string, { id: number; name: string }> = {};
  for (const [username, name, role] of USERS) {
    const [u] = await q(`INSERT INTO users (username, password_hash, name, role) VALUES ($1,$2,$3,$4)
      ON CONFLICT (username) DO UPDATE SET name = EXCLUDED.name RETURNING id, name`, [username, hash, name, role]);
    users[role] = u;
  }

  for (const [i, s] of SPECS.entries()) {
    const submitted = Date.now() - s.age * day - (i % 5) * 3600_000;
    const at = (d: number) => new Date(Math.min(submitted + d * day, Date.now() - 600_000));
    const verified = s.verified ?? s.declared.map((d) => ({ ...d, basis: 'स्थलीय जाँच' }));
    const fieldReport = {
      sources: verified,
      total_income: sumSources(verified),
      report_text: `मौके पर जाँच की गई। आवेदक ${s.name} ग्राम ${s.village} के निवासी हैं। परिवार की आय के स्रोत: ${verified.map((v) => `${v.source} ₹${v.annual_amount} (${v.basis})`).join('; ')}। कुल सत्यापित वार्षिक आय ₹${sumSources(verified)} है।`,
      verified_on: at(4).toISOString(),
    };
    const reached = s.step === 'approved' || s.step === 'rejected' ? 4 : ORDER.indexOf(s.step);
    const rejectCase = s.step === 'rejected';
    const recommendation = reached >= 3 ? { recommend: rejectCase ? 'reject' : 'approve', note: rejectCase ? 'सत्यापित आय घोषित आय से कई गुना अधिक है; स्व-घोषणा मिथ्या प्रतीत होती है।' : 'लेखपाल आख्या पूर्ण है, आय का आधार स्पष्ट है। प्रमाण पत्र जारी करने की संस्तुति की जाती है।' } : null;
    const decision = reached === 4 ? {
      decision: rejectCase ? 'reject' : 'approve',
      order_text: rejectCase
        ? `आवेदक ${s.name} का आय प्रमाण पत्र हेतु आवेदन अस्वीकार किया जाता है। कारण: स्व-घोषित आय ₹${sumSources(s.declared)} है, जबकि स्थलीय सत्यापन में परिवार की वार्षिक आय ₹${fieldReport.total_income} पाई गई। आवेदक सही आय के साथ पुनः आवेदन कर सकते हैं या उपजिलाधिकारी के समक्ष अपील कर सकते हैं।\n— तहसीलदार`
        : `प्रमाणित किया जाता है कि ${s.name}, पुत्र/पुत्री ${s.father}, निवासी ग्राम ${s.village}, ${TEHSIL} के परिवार की सभी स्रोतों से वार्षिक आय ₹${fieldReport.total_income} है।\n— तहसीलदार`,
      note: '',
    } : null;

    const [a] = await q(`INSERT INTO applications (app_no, applicant_name, father_name, village, mobile, purpose, declared_income, declared_sources, documents, step, submitted_at, due_at, field_report, recommendation, decision)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT (app_no) DO NOTHING RETURNING id`, [
      `UP/BBK/INC/2026/${String(4101 + i)}`, s.name, s.father, s.village, `98${String(39012345 + i * 7919).slice(0, 8)}`, s.purpose,
      sumSources(s.declared), JSON.stringify(s.declared), JSON.stringify(documents(s)), s.step,
      new Date(submitted), new Date(submitted + SLA_DAYS * day),
      reached >= 2 ? JSON.stringify(fieldReport) : null, recommendation && JSON.stringify(recommendation), decision && JSON.stringify(decision),
    ]);
    if (!a) continue;

    const ev = (d: number, role: string, action: string, from: string | null, to: string, note: string | null = null) =>
      q(`INSERT INTO events (application_id, actor_id, actor_name, actor_role, action, from_step, to_step, note, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [a.id, users[role]?.id ?? null, users[role]?.name ?? 'जन सेवा केंद्र', role, action, from, to, note, at(d)]);
    await ev(0, 'csc', 'submitted', null, 'doc_check');
    if (s.step === 'returned_to_applicant') { await ev(1, 'operator', 'return_to_applicant', 'doc_check', s.step, 'स्व-घोषणा पत्र संलग्न नहीं है। कृपया हस्ताक्षरित स्व-घोषणा पत्र के साथ पुनः आवेदन करें।'); continue; }
    if (reached >= 1) await ev(1, 'operator', 'forward', 'doc_check', 'field_verification');
    if (reached >= 2) await ev(4, 'lekhpal', 'submit_report', 'field_verification', 'review');
    if (reached >= 3) await ev(6, 'ri', 'recommend', 'review', 'decision', recommendation!.note);
    if (reached === 4) await ev(8, 'tehsildar', decision!.decision, 'decision', s.step);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await migrate();
  await seed();
  console.log('seeded');
  await pool.end();
}
