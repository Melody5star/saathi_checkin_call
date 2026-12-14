// A fixed safety net for heart attack warning signs, so the emergency path never depends on
// the model noticing. Saathi does not diagnose: any of these signs means "tell them to call
// 911, text the family, transfer the call", with no follow-up questions first.
// Sources: the standard heart attack warning signs (chest discomfort; pain spreading to the
// arm, jaw, neck, back or stomach; shortness of breath; cold sweat, nausea, light-headedness
// and unusual tiredness, which older adults and women often have instead of chest pain).

const SIGNS = [
  {
    key: 'chest', label: 'chest pain, pressure, tightness or heaviness',
    re: /\bchest\b[^.?!]{0,30}?\b(pain\w*|hurt\w*|ach\w*|pressure|tight\w*|heav\w*|squeez\w*|burn\w*|crush\w*)|\b(pain|pressure|tightness|heaviness|squeezing|ache)\b[^.?!]{0,15}?\b(in|on|across)\s+(my\s+|the\s+)?chest\b|\bse+n[ae]\s+(m[ea]i?n?\s+)?(dard|bhaa?ri|jakad\w*|dabaa?v|jalan)|(सीने|छाती)/gi,
  },
  {
    key: 'spreading', label: 'pain spreading to the arm, jaw, neck, back or stomach',
    re: /\b(spread\w*|mov\w*|going|go(es)?|radiat\w*|shoot\w*)\b[^.?!]{0,25}?\b(arm|arms|jaw|neck|back|stomach|shoulder)\b|\b(left|right)?\s*(arm|jaw|neck|shoulder)\b[^.?!]{0,15}?\b(pain\w*|hurt\w*|ach\w*|numb\w*)|\b(pain|ache|aching|hurting)\b[^.?!]{0,15}?\b(in|on|down)\s+(my\s+)?(left\s+|right\s+)?(arm|jaw|neck|shoulder)\b|\b(baa?nh|baazu|haath|jabd[ae]|gardan|kandh[ae])\b[^.?!]{0,15}?\bdard\b|(बाँह|बांह|जबड़|गर्दन)/gi,
  },
  {
    key: 'breath', label: 'shortness of breath',
    re: /\bshort(ness)?\s+of\s+breath\b|\bcan'?t\s+(catch\s+my\s+|get\s+my\s+)?breath\w*|\b(hard|difficult|trouble|struggling|difficulty)\s+(to\s+|in\s+)?breath\w*|\bbreathless\w*|\bout\s+of\s+breath\b|\bsaa?ns\b[^.?!]{0,20}?\b(nahi\w*|phool\w*|takleef|taklif|dikkat|ruk\w*|lene\s+m)|(सांस|साँस)/gi,
    hindiNegationIsSymptom: true, // "saans nahi aa rahi" means they can't breathe
  },
  {
    key: 'cold_sweat', label: 'cold sweat',
    re: /\bcold\s+sweat\w*|\bsweating\s+(a\s+lot|suddenly|heavily|badly)|\b(thand[aei])\s+paseen\w*|ठंडा पसीना/gi,
  },
  {
    key: 'nausea', label: 'nausea',
    re: /\bnause\w*|\bsick\s+to\s+my\s+stomach\b|\blike\s+(throwing\s+up|vomiting)\b|\bvomit\w*|\bthrow(ing)?\s+up\b|\bji\s+machal\w*|\bulti\b|(मितली|उल्टी|जी मिचल)/gi,
  },
  {
    key: 'dizzy', label: 'sudden dizziness or light-headedness',
    re: /\bdizz\w*|\blight-?\s?headed\w*|\broom\s+(is\s+)?spinning\b|\bchakk?ar\b|चक्कर/gi,
  },
  {
    key: 'tired', label: 'unusual tiredness',
    re: /\b(unusual(ly)?|very|so|extremely|suddenly|really|terribly)\s+(tired|weak|exhausted|fatigued)\b|\btired\s+for\s+no\s+reason\b|\bno\s+energy\s+at\s+all\b|\bbahut\s+(thakaa?n|thak\w*|kamzor\w*|kamjor\w*)|(बहुत थकान|बहुत कमज़ोरी|बहुत कमजोरी)/gi,
  },
];

const NEGATORS = new Set(['no', 'not', 'never', 'without', "don't", 'dont', "doesn't", 'doesnt', "didn't", 'didnt', "isn't", 'isnt', "haven't", 'havent', "wasn't", 'wasnt', 'nothing', 'none', 'any']);
const HINDI_NEG = /^\s*(\S+\s+){0,3}?(nahi|nahin|nahee|नहीं)\b/i;

function negatedBefore(before) {
  const clause = before.split(/[.?!,;]/).pop() || '';
  const words = clause.toLowerCase().replace(/[^\p{L}'\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const last = words.slice(-3);
  return last.some((w, i) => NEGATORS.has(w) && !(w === 'no' && (words[words.length - last.length + i - 1] === 'oh')));
}

function negatedAfter(after) {
  const clause = (after.split(/[.?!,;]/)[0] || '');
  return HINDI_NEG.test(clause);
}

// Returns the warning signs found in what the parent said: [{ key, label, phrase }].
export function heartWarningSigns(text) {
  const t = String(text || '');
  const found = [];
  for (const sign of SIGNS) {
    sign.re.lastIndex = 0;
    let m;
    while ((m = sign.re.exec(t))) {
      const before = t.slice(0, m.index);
      const after = t.slice(m.index + m[0].length);
      const negated = negatedBefore(before) || (!sign.hindiNegationIsSymptom && negatedAfter(after));
      if (!negated) { found.push({ key: sign.key, label: sign.label, phrase: m[0].trim() }); break; }
    }
  }
  return found;
}

export const HEART_WARNING_SIGN_LABELS = SIGNS.map((s) => s.label);
