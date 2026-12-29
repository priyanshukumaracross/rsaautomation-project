// Approved RSA / RSR service catalogue + mandatory questions per category.
// CONFIG, not code — edit here (or load from your CRM/catalogue API). The AI reads this list to
// classify free text, and the backend uses `required` to refuse incomplete cases.
// `options` turn a question into WhatsApp reply buttons (≤3) or a list (≤10).
//
// NOTE: RSA vs RSR assignment mirrors the Voice Bot placeholder — align with Across Assist's definitions.

const yesNo = [
  { id: 'yes', en: 'Yes', hi: 'हाँ' },
  { id: 'no', en: 'No', hi: 'नहीं' },
];

const tyreTypes = [
  { id: 'tubeless', en: 'Tubeless', hi: 'Tubeless' },
  { id: 'tube', en: 'Tube-type', hi: 'Tube वाला' },
  { id: 'not_sure', en: 'Not sure', hi: 'पता नहीं' },
];
const tyreLooks = [
  { id: 'puncture', en: 'Puncture / just flat', hi: 'पंचर / हवा निकल गई' },
  { id: 'cut_burst', en: 'Cut or burst', hi: 'कटा या फटा' },
  { id: 'rim_bent', en: 'Rim bent', hi: 'रिम टेढ़ा' },
];

export const commonQuestions = [
  {
    field: 'customer_safe',
    required: true,
    en: 'Before we proceed, may I confirm that you and everyone with you are safe at the moment?',
    hi: 'आगे बढ़ने से पहले, क्या आप और आपके साथ के सभी लोग इस समय सुरक्षित हैं?',
    options: yesNo,
  },
  {
    field: 'vehicle_drivable',
    required: true,
    en: 'Can the vehicle be driven at the moment?',
    hi: 'क्या गाड़ी इस समय चलने की हालत में है?',
    options: [
      { id: 'drivable', en: 'Yes, drivable', hi: 'हाँ, चल सकती है' },
      { id: 'not_drivable', en: 'No, stuck', hi: 'नहीं, रुकी हुई है' },
    ],
  },
];

export const catalogue = [
  {
    code: 'BATTERY',
    en: 'Battery / jump start',
    hi: 'बैटरी / जम्प स्टार्ट',
    serviceType: 'RSR',
    keywords: ['battery', 'jump start', 'self nahi', 'not starting', 'won\'t start', 'wont start', 'isn\'t starting', 'not start', 'start nahi', 'start nhi', 'dead battery', 'बैटरी', 'स्टार्ट नहीं'],
    questions: [
      {
        field: 'start_behaviour',
        required: true,
        en: 'When you try to start the vehicle, does it not start at all, or does it struggle to start?',
        hi: 'स्टार्ट करने पर क्या गाड़ी बिल्कुल स्टार्ट नहीं हो रही, या स्टार्ट होने में दिक्कत हो रही है?',
        options: [
          { id: 'no_start', en: 'Not starting', hi: 'बिल्कुल नहीं' },
          { id: 'struggles', en: 'Struggles', hi: 'दिक्कत से' },
        ],
      },
    ],
  },
  {
    code: 'FLAT_TYRE',
    en: 'Flat tyre',
    hi: 'टायर पंचर / फटना',
    serviceType: 'RSR',
    keywords: ['tyre', 'tire', 'puncture', 'panchar', 'flat', 'burst', 'stepney', 'टायर', 'पंचर'],
    questions: [
      {
        field: 'tyre_position',
        required: true,
        en: 'May I know which tyre is affected?',
        hi: 'क्या मैं जान सकती हूँ कि कौन-सा टायर खराब हुआ है?',
        options: [
          { id: 'front', en: 'Front', hi: 'आगे का' },
          { id: 'rear', en: 'Rear', hi: 'पीछे का' },
        ],
      },
      // Playbook R-TY routes by vehicle: a two-wheeler has no stepney (TY-2-01/02), so it is never asked.
      // 2W: tube-type → tube repair on the spot; tubeless → puncture plug on the spot; only a cut/burst tyre or bent rim is towed.
      { field: 'tyre_type', cls: ['2w'], required: true, en: 'Is it a tubeless tyre (alloy wheels, most new scooters) or a tube-type tyre (spoke wheels)?', hi: 'टायर tubeless है (alloy wheel, ज़्यादातर नए scooter) या tube वाला (spoke wheel)?', options: tyreTypes },
      { field: 'tyre_condition', cls: ['2w'], required: true, when: (a) => a.tyre_type !== 'tube', en: 'What does the tyre look like?', hi: 'टायर कैसा दिख रहा है?', options: tyreLooks },
      // 4W (TY-4-03/04): how it looks, then the stepney and the tools to fit it.
      { field: 'tyre_condition', cls: ['4w', 'lcv'], required: true, en: 'What does the tyre look like?', hi: 'टायर कैसा दिख रहा है?', options: tyreLooks },
      {
        field: 'spare_available', cls: ['4w', 'lcv'], required: true,
        en: 'Is there a stepney (spare wheel) in good condition, with the jack and wheel spanner?',
        hi: 'क्या गाड़ी में ठीक हालत की स्टेपनी है, jack और पाना (spanner) के साथ?',
        options: [
          { id: 'yes', en: 'Yes, with tools', hi: 'हाँ, औज़ार भी हैं' },
          { id: 'no_tools', en: 'Spare, no tools', hi: 'स्टेपनी है, औज़ार नहीं' },
          { id: 'no', en: 'No usable spare', hi: 'स्टेपनी नहीं है' },
        ],
      },
      // 3W (TY-3-01): autos carry a stepney.
      { field: 'spare_available', cls: ['3w'], required: true, en: 'Is there a stepney (spare wheel) in the vehicle?', hi: 'क्या गाड़ी में स्टेपनी है?', options: yesNo },
      { field: 'tyre_condition', cls: ['3w'], required: true, when: (a) => a.spare_available === 'no', en: 'What does the tyre look like?', hi: 'टायर कैसा दिख रहा है?', options: tyreLooks },
      // No usable spare and only a puncture (TY-3-02 / TY-4-07): tubeless → plug on the spot.
      { field: 'tyre_type', cls: ['3w', '4w', 'lcv'], required: true, when: (a) => a.spare_available === 'no' && a.tyre_condition === 'puncture', en: 'Is it a tubeless tyre?', hi: 'क्या टायर tubeless है?', options: tyreTypes },
    ],
  },
  {
    code: 'BREAKDOWN',
    en: 'Breakdown',
    hi: 'गाड़ी ब्रेकडाउन',
    serviceType: 'RSA',
    keywords: ['breakdown', 'broke down', 'broken down', 'stopped', 'not moving', "won't move", 'wont move', 'not move', 'stuck', 'stalled', 'not running', 'engine', 'band ho gayi', 'chal nahi', 'nahi chal', 'kharab', 'खराब', 'बंद', 'रुक', 'ब्रेकडाउन', 'overheat', 'smoke'],
    questions: [
      {
        field: 'symptoms',
        required: true,
        en: 'Could you please describe what you noticed — for example, a warning light, an unusual noise, or did it just stop?',
        hi: 'क्या आप कृपया बता सकते हैं कि आपने क्या नोटिस किया — जैसे कोई warning light, अलग सी आवाज़, या गाड़ी अचानक रुक गई?',
      },
    ],
  },
  {
    code: 'TOWING',
    en: 'Towing / recovery',
    hi: 'टोइंग / रिकवरी',
    serviceType: 'RSA',
    keywords: ['tow', 'towing', 'recovery', 'workshop', 'crane', 'टो', 'टोइंग'],
    questions: [
      { field: 'tow_reason', required: true, en: 'Why does the vehicle need to be towed?', hi: 'गाड़ी को टो करने की ज़रूरत क्यों है?' },
      { field: 'drop_location', required: false, en: 'Any preferred workshop or dealer to drop it at?', hi: 'क्या गाड़ी किसी ख़ास वर्कशॉप/डीलर पर ले जानी है?' },
    ],
  },
  {
    code: 'ACCIDENT',
    en: 'Accident assistance',
    hi: 'एक्सीडेंट असिस्टेंस',
    serviceType: 'RSA',
    keywords: ['accident', 'collision', 'crash', 'hit', 'टक्कर', 'एक्सीडेंट', 'takra'],
    questions: [
      {
        field: 'injuries',
        required: true,
        en: 'Your safety is our first priority. May I know whether you or anyone with you is hurt?',
        hi: 'आपकी सुरक्षा हमारी पहली प्राथमिकता है। क्या आपको या आपके साथ किसी को चोट तो नहीं आई?',
        options: [
          { id: 'no_injury', en: 'No one injured', hi: 'किसी को नहीं' },
          { id: 'injured', en: 'Yes, injured', hi: 'हाँ, चोट लगी है' },
        ],
      },
      { field: 'damage_description', required: true, en: 'Where is the vehicle damaged and how badly?', hi: 'गाड़ी को कहाँ और कितना नुकसान हुआ है?' },
    ],
  },
  {
    code: 'FUEL',
    en: 'Fuel delivery',
    hi: 'फ्यूल डिलीवरी',
    serviceType: 'RSR',
    keywords: ['fuel', 'petrol', 'diesel', 'cng', 'out of fuel', 'पेट्रोल', 'डीज़ल', 'खत्म'],
    questions: [
      {
        field: 'fuel_type',
        required: true,
        en: 'Which fuel do you need?',
        hi: 'कौन सा फ्यूल चाहिए?',
        options: [
          { id: 'petrol', en: 'Petrol', hi: 'पेट्रोल' },
          { id: 'diesel', en: 'Diesel', hi: 'डीज़ल' },
          { id: 'cng', en: 'CNG', hi: 'CNG' },
        ],
      },
    ],
  },
  {
    code: 'KEY_LOCKOUT',
    en: 'Key lockout',
    hi: 'चाबी / लॉकआउट',
    serviceType: 'RSR',
    keywords: ['key', 'keys', 'locked', 'lockout', 'chabi', 'chaabi', 'चाबी', 'lock'],
    questions: [
      {
        field: 'key_issue',
        required: true,
        en: 'What happened to the key?',
        hi: 'चाबी के साथ क्या हुआ?',
        options: [
          { id: 'locked_inside', en: 'Locked inside', hi: 'अंदर रह गई' },
          { id: 'lost', en: 'Lost', hi: 'खो गई' },
          { id: 'broken', en: 'Broken', hi: 'टूट गई' },
        ],
      },
    ],
  },
  {
    code: 'OTHER_MECHANICAL',
    en: 'Other mechanical issue',
    hi: 'अन्य तकनीकी खराबी',
    serviceType: 'RSA',
    keywords: ['brake', 'clutch', 'gear', 'steering', 'ब्रेक', 'क्लच'],
    questions: [{ field: 'symptoms', required: true, en: 'Could you please describe what is wrong with the vehicle?', hi: 'क्या आप कृपया बता सकते हैं कि गाड़ी में क्या परेशानी है?' }],
  },
];

export function getCategory(code) {
  return catalogue.find((c) => c.code === String(code || '').toUpperCase().trim()) || null;
}

/** '2w' | '3w' | '4w' | 'lcv' from a CRM vehicle (the API sends `cls`; older records only `kind` / the model name). */
export function vehicleClassOf(v) {
  if (!v) return null;
  if (v.cls) return v.cls;
  const name = `${v.type || ''} ${v.makeModel || ''}`.toLowerCase();
  if (/3 ?w|three|auto ?rickshaw|e-?rickshaw|\bape\b|treo|\bre (compact|maxima)|alfa|bajaj maxima|super king/.test(name)) return '3w';
  if (v.kind === 'bike' || /2 ?w|two|scooter|activa|jupiter|access|dio|pleasure|ntorq|splendor|passion|pulsar|platina|apache|shine|unicorn|hornet|classic|bullet|hunter|meteor|himalayan|fz|r15|mt-?15|duke|ather|chetak|iqube|ola s1|vida|xpulse|glamour|ray ?zr|fascino|burgman|avenger|dominar|raider|ronin|xtreme|livo|sp ?125|hf deluxe|xl ?100/.test(name)) return '2w';
  if (/pickup|bolero (maxx|camper)|dost|intra|super carry|ace\b|eeco cargo|jeeto|supro/.test(name)) return 'lcv';
  return '4w';
}

/** Questions for a category, for this vehicle class (null = all of them) and the answers so far (conditional ones). */
export function questionsFor(category, cls = null, answers = null) {
  return [...commonQuestions, ...(category?.questions || [])].filter(
    (q) => (!cls || !q.cls || q.cls.includes(cls)) && (!answers || !q.when || q.when(answers)),
  );
}

/** The playbook's tyre outcome (TY-2/3/4 trees) → on-spot repair or a tow, and what the technician does. */
export function tyreOutcome(cls, a = {}) {
  const spare = a.spare_available === 'yes' || a.spare_available === 'no_tools';
  const look = a.tyre_condition;
  const out = (tow, en, hi, extra = {}) => ({ tow, en, hi, ...extra });
  if (cls === '2w') {
    if (a.tyre_type === 'tube') return out(false, 'Tube puncture repair on the spot', 'मौके पर tube का पंचर ठीक होगा');
    if (look === 'cut_burst' || look === 'rim_bent') return out(true, 'Tow to the nearest tyre shop on a two-wheeler carrier (tyre is cut/burst or rim bent)', 'टायर कटा/फटा या रिम टेढ़ा है, इसलिए bike carrier से नज़दीकी टायर दुकान तक ले जाया जाएगा', { wheelsRoll: look !== 'rim_bent' });
    return out(false, 'Tubeless puncture repair on the spot', 'मौके पर tubeless पंचर ठीक होगा');
  }
  if (spare) return out(false, a.spare_available === 'no_tools' ? 'Spare wheel change on the spot (technician brings the tools)' : 'Spare wheel change on the spot', a.spare_available === 'no_tools' ? 'मौके पर स्टेपनी बदली जाएगी (technician औज़ार लाएँगे)' : 'मौके पर स्टेपनी बदली जाएगी');
  if (look === 'cut_burst' || look === 'rim_bent') return out(true, 'Tow to the nearest tyre shop (tyre damaged, no usable spare)', 'टायर खराब है और स्टेपनी नहीं है, इसलिए नज़दीकी टायर दुकान तक towing होगी', { wheelsRoll: look !== 'rim_bent' });
  if (a.tyre_type === 'tube' || (cls === '3w' && a.tyre_type === 'not_sure')) {
    return cls === '3w'
      ? out(false, 'Tube puncture repair on the spot', 'मौके पर tube का पंचर ठीक होगा')
      : out(true, 'Tow to the nearest tyre shop for a tube repair (tube-type tyre, no spare)', 'Tube वाला टायर है और स्टेपनी नहीं है, इसलिए टायर दुकान तक towing होगी');
  }
  return out(false, 'Tubeless puncture repair on the spot', 'मौके पर tubeless पंचर ठीक होगा');
}

/** All distinct answer fields (used in the AI extraction schema). */
export const allFields = [...new Set([...commonQuestions, ...catalogue.flatMap((c) => c.questions)].map((q) => q.field))];

/** Human-readable answer (option label if it was an option id). */
export function answerLabel(question, value, lang = 'en') {
  const opt = question?.options?.find((o) => o.id === value);
  return opt ? opt[lang] || opt.en : String(value ?? '');
}
