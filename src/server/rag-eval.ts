// Retrieval eval: labelled officer questions → the rule section that answers them. Reports hit@1, hit@3, MRR.
// Run with and without GEMINI_API_KEY to compare keyword-only vs hybrid retrieval.
import { pool, migrate } from './db.ts';
import { ingestRules, searchRules } from './rag.ts';

const CASES: [string, string][] = [
  ['खेती की आय कैसे निकालें', 'कृषि आय का आकलन'],
  ['बटाई पर दी ज़मीन की आमदनी जोड़ें या नहीं', 'कृषि आय का आकलन'],
  ['छात्र के लिए किसकी आमदनी गिनी जाएगी', 'परिवार की आय में क्या जोड़ा जाए'],
  ['उपहार में मिला पैसा आय में गिनें?', 'परिवार की आय में क्या जोड़ा जाए'],
  ['आवेदक ने कम आमदनी बताई, जाँच में ज़्यादा निकली', 'घोषित और सत्यापित आय में अंतर'],
  ['आधार और फॉर्म में नाम की स्पेलिंग अलग है', 'दस्तावेज़ों में असंगति'],
  ['पता दूसरी तहसील का है', 'दस्तावेज़ों में असंगति'],
  ['कौन से कागज़ चाहिए', 'आवश्यक दस्तावेज़'],
  ['पेंशन वाले कौन सा प्रमाण दें', 'आवश्यक दस्तावेज़'],
  ['कितने दिन में प्रमाण पत्र देना है', 'निस्तारण की समय-सीमा'],
  ['लेखपाल रिपोर्ट में क्या क्या लिखना है', 'लेखपाल का स्थलीय सत्यापन'],
  ['आर.आई. रिपोर्ट अधूरी हो तो क्या करें', 'राजस्व निरीक्षक की संस्तुति'],
  ['नामंज़ूर होने पर आवेदक कहाँ जाए', 'अस्वीकृति और अपील'],
  ['तहसीलदार संस्तुति से अलग फैसला ले तो', 'तहसीलदार का निर्णय'],
  ['आवेदन कहाँ जमा होता है', 'आवेदन का प्रवाह'],
];

await migrate();
const { embedded } = await ingestRules();
let hit1 = 0, hit3 = 0, mrr = 0;
for (const [question, expected] of CASES) {
  const ranked = (await searchRules(question, undefined, 5)).map((c) => c.section);
  const rank = ranked.indexOf(expected) + 1;
  hit1 += +(rank === 1); hit3 += +(rank >= 1 && rank <= 3); mrr += rank ? 1 / rank : 0;
  if (rank !== 1) console.log(`  miss@1: "${question}" → got [${ranked.slice(0, 3).join(' | ')}]`);
}
const n = CASES.length;
console.log(`\nmode: ${embedded ? 'hybrid (keyword + vector, RRF)' : 'keyword only'}  n=${n}`);
console.log(`hit@1 ${(hit1 / n).toFixed(2)}  hit@3 ${(hit3 / n).toFixed(2)}  MRR ${(mrr / n).toFixed(2)}`);
await pool.end();
