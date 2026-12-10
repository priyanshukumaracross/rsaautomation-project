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
      { field: 'spare_available', required: true, en: 'Is a spare tyre (stepney) available?', hi: 'क्या गाड़ी में स्टेपनी है?', options: yesNo },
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

export function questionsFor(category) {
  return [...commonQuestions, ...(category?.questions || [])];
}

/** All distinct answer fields (used in the AI extraction schema). */
export const allFields = [...new Set([...commonQuestions, ...catalogue.flatMap((c) => c.questions)].map((q) => q.field))];

/** Human-readable answer (option label if it was an option id). */
export function answerLabel(question, value, lang = 'en') {
  const opt = question?.options?.find((o) => o.id === value);
  return opt ? opt[lang] || opt.en : String(value ?? '');
}
