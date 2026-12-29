// All fixed bot copy, English + Hindi. The AI decides the language; the wording here is controlled
// (reviewable by compliance) — the AI never free-writes registration or case messages.
import { config } from '../config.js';

const B = config.brand;

// Wording follows the Across Assist call script ("Voice Bot with script and 40 scenarios"), adapted to chat:
// greet → acknowledge → ask permission/explain why → thank after every answer → summarise → reassure on close.
// {name} is injected by the flow: first name in English, "{first} जी" in Hindi (the CRM has no salutation, so no
// Mr./Ms. is guessed). Hindi uses the female forms (sakti, karungi, rahi) of the female persona.
const N = (name, pre = ', ') => (name ? `${pre}${name}` : '');

/** Good morning / afternoon / evening by India time (script A0). Hindi uses नमस्कार at all times. */
export function dayGreeting(now = new Date()) {
  const h = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(now));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

const strings = {
  en: {
    welcome: ({ name }) =>
      `${dayGreeting()}${N(name)}, and thank you for contacting ${B.name} Roadside Assistance. My name is *${B.botName}*, ${B.name}'s virtual assistant, and I'll be assisting you today.\n\nPlease let me know how I may assist you. You can tap an option below or simply describe the problem.`,
    btnRegister: 'Register a request',
    btnTrack: 'Track my request',
    btnAgent: 'Talk to an agent',
    askRegisteredPhone: `I couldn't find a policy linked to this number. May I please have the *mobile number registered with your policy*? (10 digits)`,
    invalidPhone: "I'm sorry, that doesn't look like a 10-digit mobile number. Could you please type it once more (e.g. 98XXXXXX10)?",
    phoneNotFound: ({ phone }) => `Thank you. I couldn't find a policy for *${phone}*. Could you please check the number and type it once more?`,
    otpSent: ({ masked }) => `Thank you. To keep your account safe, I've sent a 6-digit OTP by SMS to *${masked}*. Could you please type it here?`,
    otpWrong: ({ left }) => `I'm sorry, that OTP doesn't match. You have ${left} attempt${left === 1 ? '' : 's'} left.`,
    otpExpired: "That OTP has expired, so I've sent you a new one. Could you please type it here?",
    verified: ({ name }) => `Thank you${N(name)}, you're verified ✅`,
    identified: ({ name }) => `Thank you${N(name)}. I can see your account with us.`,
    chooseVehicle: 'May I confirm which vehicle needs assistance?',
    chooseVehicleBtn: 'Choose vehicle',
    vehicleSelected: ({ model, reg, plan, till }) => `I can see a policy for vehicle number *${reg}*, a *${model}* (plan *${plan}*, valid till ${till}).`,
    policyInactive: ({ reg, status, name }) =>
      `I'd like to be transparent with you${N(name)}: ${status === 'exhausted' ? `all plan services for *${reg}* have already been used` : status === 'upcoming' ? `the plan for *${reg}* has not started yet` : `I can't see an active assistance plan for *${reg}*`}, so it isn't covered by a plan right now. You can still get help as a paid service.\nI'm connecting you to my senior colleague, who will share the charges before anything is arranged.`,
    policyExpired: ({ reg, till, name }) =>
      `I'd like to be transparent with you${N(name)}: the plan for *${reg}* expired on ${till}, so this isn't covered by the plan. You can still get help as a paid service.\nI'm connecting you to my senior colleague, who will share the charges before anything is arranged.`,
    askProblem: ({ name }) => `Thank you${N(name)}. Please let me know how I may assist you today. What has happened with the vehicle?`,
    understood: ({ name, category }) =>
      `Okay${N(name)}, I'll arrange *${category}* for you.\nA few quick questions so the partner comes prepared — it takes about a minute.`,
    emergencyNote: '⚠️ Your safety is our first priority. If anyone is hurt, or there is fire or smoke, please call *112* immediately. I am marking your request as *priority*.',
    chooseOption: 'Please tap one of the options above, or type your answer.',
    askLocation: 'So that our service partner reaches you precisely, could you please share your *exact location* 📍 using the button below? You can also type the road or area with a nearby landmark.',
    shareLocationBtn: 'Send location',
    locationReceived: ({ address }) => `Thank you. Just to confirm, you're at: 📍 ${address}`,
    confirm: ({ name, vehicle, category, summary, address, answers, priority }) =>
      `Thank you for your patience${N(name)}. Let me quickly confirm the details${priority ? ' (⚠️ *PRIORITY*)' : ''}:\n\n🚗 ${vehicle}\n🛠 ${category}\n📝 ${summary}\n📍 ${address}${answers ? `\n\n${answers}` : ''}\n\nIs everything correct?`,
    btnConfirm: '✅ Yes, correct',
    btnChange: '✏️ Change something',
    btnCancel: '❌ Cancel',
    whatToChange: 'Of course. What would you like to change?',
    changeProblem: 'Problem details',
    changeLocation: 'Location',
    changeVehicle: 'Vehicle',
    creating: 'Thank you. Registering your service request now… ⏳',
    caseCreated: ({ caseId }) =>
      `✅ Thank you. I have registered your service request. Your reference number is *${caseId}*.\n\nWe're now confirming the nearest available partner. As soon as they confirm, you'll get their details and arrival time right here.\n\nMeanwhile, for your safety, please wait at a safe spot and keep your phone reachable, so the service partner can contact you on arrival.`,
    caseFailed: "I'm sorry, I wasn't able to register the request just now. So that nothing is delayed, I'm connecting you to my senior colleague, who has all your details.",
    dealerAssigned: ({ caseId, dealer, contact, phone, eta, vehicleNo, trackingUrl }) =>
      `*${dealer}* has confirmed your request *${caseId}* and will reach you in about *${eta} minutes*.\n\n👨‍🔧 Technician: ${contact} (${phone})${vehicleNo ? `\n🚚 Vehicle no.: *${vehicleNo}*` : ''}${trackingUrl ? `\n📍 Track live: ${trackingUrl}` : ''}`,
    reassigning: "I'm sorry, the first partner wasn't able to take your request. I'm assigning the next nearest available partner right away, and I'll update you here.",
    noDealer: "We're in the process of assigning the nearest available service partner for you. Our operations team is personally on it, and I'll update you here as soon as it's confirmed.",
    status_ON_THE_WAY: ({ caseId }) => `🚚 Our service partner is on the way to you (request ${caseId}). Please keep your phone reachable.`,
    status_REACHED: ({ caseId }) => `📍 Our system shows that the partner has reached your location (request ${caseId}). If they haven't met you yet, please let me know here.`,
    status_COMPLETED: ({ caseId }) =>
      `✅ Our partner has updated that the service is complete for request ${caseId}. I hope everything is working to your satisfaction.\n\nOn a scale of 1 to 5, how would you rate the assistance you received today?`,
    rateBtn: 'Rate service',
    rated: ({ name }) => `Thank you for your feedback${N(name)}. Thank you for choosing ${B.name}. Have a safe journey. 🙏`,
    // ── Automation journey (proactive updates, confirmations, recovery) ──
    caseCreatedEta: ({ caseId, eta }) =>
      `✅ Thank you. I have registered your service request. Your reference number is *${caseId}*.\n\nHelp should reach you in about *${eta} minutes*. As soon as the partner is confirmed, you'll receive their details and a live tracking link right here.\n\nMeanwhile, for your safety, please wait at a safe spot and keep your phone reachable.`,
    trackingLink: ({ url }) => `📍 You can track your partner live here: ${url}`,
    arrivalQ: ({ caseId }) => `📍 Our partner has marked that they've reached your location (request ${caseId}). Have they reached you?`,
    btnArrivedYes: 'Yes, they are here',
    btnArrivedNo: 'No, not yet',
    arrivedThanks: 'Thank you for confirming. The partner will check your vehicle and record its condition before starting work.',
    arrivedNo: "I'm sorry about that. I've alerted the partner to call you right away, and a senior colleague is checking this with them now.",
    completedInfo: ({ caseId }) => `✅ Your request ${caseId} is complete. If you need anything else, just write here.`,
    closureQ: ({ caseId }) => `✅ Our partner has updated that the service is complete for request ${caseId}. Is your vehicle working fine now?`,
    btnResolvedYes: 'Yes, all good',
    btnResolvedNo: 'No, still a problem',
    resolvedNo: "I'm sorry the problem isn't solved yet. I've reopened this with a senior colleague, who has all the details and will contact you shortly.",
    feedbackQ: 'Thank you! One last question — is there anything we could have done better? You can type it here, or tap Skip.',
    btnSkip: 'Skip',
    feedbackThanks: ({ name }) => `Thank you${N(name)} — your feedback goes straight to our service team. Have a safe journey. 🙏`,
    etaBreach: ({ eta, reassigned }) =>
      reassigned
        ? `I'm really sorry for the delay. I've assigned another partner to reach you faster${eta ? ` — they should be with you in about *${eta} minutes*` : ''}. I'll keep you updated right here.`
        : `Our partner is running a little late, and I'm sorry about that. I've just checked with them — they'll reach you in about *${eta} minutes*. I'll keep you updated right here.`,
    escalated: "A senior colleague is now personally handling your request. They have all your details, so you won't need to repeat anything.",
    callDroppedWeb: ({ caseId }) =>
      caseId
        ? `It looks like our call got cut. Don't worry — your request *${caseId}* continues from where we left off. Type here any time, or tap 📞 to talk again.`
        : "It looks like our call got cut. Don't worry — I have your details. Type here to continue, or tap 📞 to talk again.",
    callDropped: ({ caseId }) =>
      caseId
        ? `It looks like our call got cut. Don't worry — your request *${caseId}* continues from where we left off. Reply here any time, or we'll call you back shortly.`
        : "It looks like our call got cut. Don't worry — I have your details, and we'll continue from where we left off. Reply here, or we'll call you back shortly.",
    locationLink: ({ url }) => `📍 Please share your exact location so we can send help to the right spot:\n${url}\n\nOr tap 📎 → Location → Send your current location.`,
    locationThanks: ({ address }) => `Thank you, I've received your location: *${address}*. Please continue on the call.`,
    trackNone: "I can't see any open requests for you right now.",
    trackHeader: 'Here are your open requests:',
    outOfScope: `I'm here to help with ${B.name} roadside assistance: registering or tracking a request, or questions about our services. Is there a problem with your vehicle that I can help with?`,
    handoffQueued: "So that you get the best assistance, I'm connecting you to my senior colleague. I've shared all your details, so you won't need to repeat anything. Please stay on this chat.",
    agentJoined: ({ agent }) => `👩‍💼 *${agent}* from ${B.name} has joined the chat.`,
    agentClosed: `Thank you for choosing ${B.name}. My colleague has closed this chat; if you need anything else, just type *hi*. Have a safe journey. 🙏`,
    backToBot: `You're back with *${B.botName}*, the virtual assistant. Is there anything else I may assist you with?`,
    cancelled: "Of course, I've cancelled that request. If you need help at any time, just type *hi*. Have a safe journey.",
    confirmCancel: 'May I confirm that you want to *cancel* this request? The details shared so far will be discarded.',
    btnYesCancel: 'Yes, cancel',
    btnNoContinue: 'No, continue',
    smalltalk: ({ name }) => `Thank you for choosing ${B.name}${N(name)}. Please be assured we are tracking your request closely. Have a safe journey. 🙏`,
    resume: 'Thank you. Now, coming back to your request:',
    anythingElse: ({ name }) => `Is there anything else I may assist you with${N(name)}?`,
    error: "I'm sorry, something went wrong on my side. Please try once more, or type *agent* and I'll connect you to my colleague.",
    tooManyFailures: "I'm sorry, I wasn't able to verify your number. So that you get the best assistance, I'm connecting you to my senior colleague.",
    langSet: 'Thank you. We will continue in *English*. You can change the language anytime from the menu.',
    // '' = no thank-you this time: thanking after every single answer sounds scripted.
    ack: ['Thanks.', 'Thank you.', 'Thanks for confirming.', '', ''],
    notUnderstood: "I'm sorry, I couldn't quite follow that.",
    locationNotReceived: "Thank you. I haven't received your location yet 📍 Could you please tap *Send location* below and allow location access when your phone asks? You can also type your full address with a nearby landmark (e.g. _Sector 44, near Huda City Centre, Gurgaon_).",
    hazardAdvice: 'Thank you for telling me. For your safety, please switch on the hazard lights and wait at a safe distance from moving traffic.',
    concern_highway: 'For your safety, please switch on the hazard lights and, if it is safe to step out, wait behind the crash barrier, away from moving traffic.',
    concern_angry: ({ name }) => `I'm really sorry about this${N(name)}. I'm looking into it myself right now.`,
    concern_scared: ({ name }) =>
      `Please don't worry${N(name)}, I'm with you, and your request is on priority. Keep the hazard lights on and the doors locked, and don't open the door for anyone you don't know. If you ever feel unsafe, please call *112*.`,
    concern_urgent: ({ name }) => `I'll keep this quick${N(name)}: just a couple of questions so the right help is sent the first time.`,
    // ── Behaviour playbook (script Part C) ──
    angerStatus: ({ status }) => `Here is where things stand: ${status}. I'm keeping a close watch on it, and you'll get the next update right here the moment it changes.`,
    angerNoCase: "Let me get help to you as quickly as possible.",
    abuseBoundary: ({ name }) => `${name ? `${name}, ` : ''}I want to help you fully, and I'll be able to do that best if we speak respectfully.`,
    abuseHandover: ({ name }) => `${name ? `${name}, s` : 'S'}o that your concern reaches the right person, I'm connecting you to my senior colleague.`,
    threat: ({ name }) =>
      `I'm truly sorry${N(name)}. You have every right to share your experience. I'd like to get this put right for you, so I'm connecting you to my senior colleague, who will register a formal complaint and take it forward.`,
    compensation: ({ name }) =>
      `I'm truly sorry${N(name)}. This is far below the service you should have received. I'm not authorised to decide on compensation, so I'm connecting you to my senior colleague, who will register your complaint and review this with you.`,
    extraMoney: ({ name }) =>
      `Thank you for telling me${N(name)}. Please don't make any extra payment that you haven't been told about by ${B.name}. I'm connecting you to my senior colleague right away to check this for you.`,
    misconduct: ({ name }) =>
      `I'm truly sorry${N(name)}, this should not have happened. I'm connecting you to my senior colleague right away, who will look into it personally.`,
    unsafePartner: ({ name }) =>
      `Your safety comes first${N(name)}. If you feel in danger, please call *112* right now and stay in a safe, public place. I'm connecting you to my senior colleague immediately, and you won't need to continue with that partner.`,
    unwell: ({ name }) =>
      `I'm sorry you're not feeling well${N(name)}. Please call *112* now for medical help. If you can, sit down in the shade or somewhere safe, and drink some water. I'm connecting you to my senior colleague, who will stay with you and arrange help for the vehicle.`,
    safetyInterrupt: ({ name }) =>
      `I'm truly sorry to hear this${N(name)}. Your safety is our first priority. Please call *112* immediately for medical, police or fire assistance, and if it is safe, please move away from the vehicle. I'm connecting you to my senior colleague, who will stay with you on this chat and arrange help for the vehicle.`,
    safeRelief: "Good to know everyone is safe. As a precaution, please switch on the hazard lights and wait at a safe distance from moving traffic.",
    robot: ({ name }) =>
      `Yes${N(name)}, I'm *${B.botName}*, ${B.name}'s virtual assistant. I can arrange your roadside help right now, and if you'd prefer to speak with a person at any point, just say so and I'll connect you straight away.`,
    recording: 'This chat is stored for quality and service purposes, and your details are used only to arrange and track your assistance.',
    minimalPath: ({ name }) => `Of course${N(name)}. Only the quick questions that decide what we send — tap the answers, then I'll send help right away.`,
    driving: ({ name }) => `${name ? `${name}, f` : 'F'}or your safety, please first stop the vehicle at a safe spot on the side of the road and switch on the hazard lights. Please message me once you've stopped; I'll be right here.`,
    unsupportedLanguage: `I'm sorry, I can assist in English or Hindi. I'm connecting you to my colleague, who will help you further.\nमाफ़ कीजिए, मैं English या हिंदी में सहायता कर सकती हूँ। मैं आपको अपने साथी से जोड़ रही हूँ।`,
    // Playbook probing (Across Assist RSA Playbook)
    probeFreeText: 'Please tell me in a few words what you see — an expert will look at it before we send anyone.',
    probeHandoff: "I'm connecting you to my colleague now. They have everything you've told me, so you won't need to repeat anything.",
    selfHarm: "I'm really sorry you're feeling this way. You're not alone — I'm connecting you to a trained colleague right now. You can also call the Tele-MANAS helpline on *14416* (free, 24×7).",
    // Playbook outcome names and notes are agent-facing: they go to the CRM log, never to the customer.
    pbPhoneFix: () => "Glad it's working now. No technician is needed. If it happens again, just message me and I'll help straight away.",
    pbReferral: () => "From what you've told me, it's safe to drive gently to the nearest workshop — no tow or technician is needed. If anything gets worse on the way, stop safely and message me.",
    pbCoverage: ({ reg, status, till }) => `Your plan for *${reg}* is *${status}*${till && till !== '-' ? ` (valid till ${till})` : ''}. It covers roadside help such as battery jump start, flat tyre, fuel delivery, key help and towing.`,
    pbNothingToCancel: "I don't see an open request to cancel.",
    pbCancelled: ({ caseId }) => `Done — request *${caseId}* is cancelled and the partner has been informed.`,
    pbCancelledFixed: ({ caseId }) => `Good to hear it started. Request *${caseId}* is cancelled. If a warning light is still on, please get it checked at your dealer soon.`,
    pbPolice: 'A vehicle held by the police, impounded or stolen has to be released by the police first. Once it is released, message me and I will arrange help right away.',
    pbEnquiry: ({ outcome }) => `For this (${outcome}) roadside help isn't needed — please contact your dealer or insurer's customer care. Is the vehicle facing any problem right now?`,
    secondMiss: "I'm sorry I couldn't follow that. So that you get the best assistance, I'm connecting you to my senior colleague. I've shared everything you've told me, so you won't need to repeat it.",
    langChange: 'Change language',
    ratingWords: ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'],
  },
  hi: {
    welcome: ({ name }) =>
      `नमस्कार${N(name, ' ')}, ${B.name} रोडसाइड असिस्टेंस से संपर्क करने के लिए धन्यवाद। मेरा नाम *${B.botName}* है, मैं ${B.name} की वर्चुअल असिस्टेंट हूँ, और आज मैं आपकी सहायता करूँगी।\n\nकृपया बताइए, मैं आपकी किस प्रकार सहायता कर सकती हूँ? नीचे विकल्प चुनें या अपनी परेशानी लिखें।`,
    btnRegister: 'रिक्वेस्ट दर्ज करें',
    btnTrack: 'रिक्वेस्ट स्टेटस',
    btnAgent: 'एजेंट से बात करें',
    askRegisteredPhone: 'मुझे इस नंबर से जुड़ी कोई policy नहीं मिली। क्या आप कृपया policy के साथ *registered मोबाइल नंबर* बता सकते हैं? (10 अंक)',
    invalidPhone: 'माफ़ कीजिए, यह 10 अंकों का मोबाइल नंबर नहीं लग रहा। क्या आप कृपया एक बार फिर लिख सकते हैं?',
    phoneNotFound: ({ phone }) => `धन्यवाद। मुझे *${phone}* पर कोई policy नहीं मिली। क्या आप कृपया नंबर जाँचकर एक बार फिर लिख सकते हैं?`,
    otpSent: ({ masked }) => `धन्यवाद। आपके अकाउंट की सुरक्षा के लिए मैंने *${masked}* पर SMS से 6 अंकों का OTP भेजा है। क्या आप कृपया उसे यहाँ लिख सकते हैं?`,
    otpWrong: ({ left }) => `माफ़ कीजिए, OTP मेल नहीं खा रहा। ${left} प्रयास बाकी हैं।`,
    otpExpired: 'OTP की समय-सीमा खत्म हो गई थी, इसलिए मैंने नया OTP भेजा है। कृपया उसे यहाँ लिखें।',
    verified: ({ name }) => `धन्यवाद${N(name, ' ')}, आपका वेरिफ़िकेशन हो गया ✅`,
    identified: ({ name }) => `धन्यवाद${N(name, ' ')}। मुझे आपका अकाउंट दिख रहा है।`,
    chooseVehicle: 'क्या मैं जान सकती हूँ कि किस गाड़ी के लिए सहायता चाहिए?',
    chooseVehicleBtn: 'गाड़ी चुनें',
    vehicleSelected: ({ model, reg, plan, till }) => `मुझे गाड़ी नंबर *${reg}*, *${model}* के लिए policy दिख रही है (plan *${plan}*, ${till} तक मान्य)।`,
    policyInactive: ({ reg, status, name }) =>
      `मैं आपको स्पष्ट रूप से बताना चाहूँगी${N(name, ' ')}: ${status === 'exhausted' ? `*${reg}* के plan की सभी सेवाएँ इस्तेमाल हो चुकी हैं` : status === 'upcoming' ? `*${reg}* का plan अभी शुरू नहीं हुआ है` : `*${reg}* पर कोई सक्रिय plan नहीं दिख रहा`}, इसलिए यह अभी plan में कवर नहीं है। आप फिर भी paid सेवा के रूप में मदद ले सकते हैं।\nमैं आपको अपने वरिष्ठ साथी से जोड़ रही हूँ, जो कुछ भी भेजने से पहले आपको charges बताएँगे।`,
    policyExpired: ({ reg, till, name }) =>
      `मैं आपको स्पष्ट रूप से बताना चाहूँगी${N(name, ' ')}: *${reg}* का plan ${till} को समाप्त हो गया है, इसलिए यह अभी plan में कवर नहीं है। आप फिर भी paid सेवा के रूप में मदद ले सकते हैं।\nमैं आपको अपने वरिष्ठ साथी से जोड़ रही हूँ, जो कुछ भी भेजने से पहले आपको charges बताएँगे।`,
    askProblem: ({ name }) => `धन्यवाद${N(name, ' ')}। कृपया बताइए, मैं आज आपकी किस प्रकार सहायता कर सकती हूँ? गाड़ी के साथ क्या हुआ है?`,
    understood: ({ name, category }) =>
      `ठीक है${N(name, ' ')}, मैं आपके लिए *${category}* की व्यवस्था करती हूँ।\nकुछ छोटे सवाल, ताकि पार्टनर पूरी तैयारी के साथ आएँ — बस एक मिनट लगेगा।`,
    emergencyNote: '⚠️ आपकी सुरक्षा हमारी पहली प्राथमिकता है। अगर किसी को चोट लगी है या आग/धुआँ है, तो कृपया तुरंत *112* पर कॉल करें। आपकी request *प्राथमिकता* पर रखी जा रही है।',
    chooseOption: 'कृपया ऊपर दिए विकल्पों में से चुनें, या अपना जवाब लिखें।',
    askLocation: 'ताकि हमारे सर्विस पार्टनर आप तक सही पहुँच सकें, क्या आप कृपया नीचे दिए बटन से अपनी *सटीक location* 📍 भेज सकते हैं? आप सड़क या एरिया और पास का कोई landmark भी लिख सकते हैं।',
    shareLocationBtn: 'लोकेशन भेजें',
    locationReceived: ({ address }) => `धन्यवाद। कन्फ़र्म कर लेती हूँ, आप यहाँ हैं: 📍 ${address}`,
    confirm: ({ name, vehicle, category, summary, address, answers, priority }) =>
      `आपके धैर्य के लिए धन्यवाद${N(name, ' ')}। मैं एक बार जानकारी कन्फ़र्म कर लेती हूँ${priority ? ' (⚠️ *प्राथमिकता*)' : ''}:\n\n🚗 ${vehicle}\n🛠 ${category}\n📝 ${summary}\n📍 ${address}${answers ? `\n\n${answers}` : ''}\n\nक्या सब सही है?`,
    btnConfirm: '✅ हाँ, सही है',
    btnChange: '✏️ कुछ बदलें',
    btnCancel: '❌ रद्द करें',
    whatToChange: 'ज़रूर। आप क्या बदलना चाहेंगे?',
    changeProblem: 'परेशानी का विवरण',
    changeLocation: 'लोकेशन',
    changeVehicle: 'गाड़ी',
    creating: 'धन्यवाद। आपकी service request दर्ज की जा रही है… ⏳',
    caseCreated: ({ caseId }) =>
      `✅ धन्यवाद। मैंने आपकी service request दर्ज कर दी है। आपका reference नंबर *${caseId}* है।\n\nहम अभी सबसे नज़दीकी उपलब्ध पार्टनर कन्फ़र्म कर रहे हैं। कन्फ़र्म होते ही उनकी जानकारी और पहुँचने का समय आपको यहीं मिल जाएगा।\n\nतब तक, आपकी सुरक्षा के लिए, कृपया किसी सुरक्षित जगह पर प्रतीक्षा करें और अपना फ़ोन चालू रखें, ताकि सर्विस पार्टनर पहुँचकर आपसे संपर्क कर सकें।`,
    caseFailed: 'माफ़ कीजिए, अभी request दर्ज नहीं हो पाई। कोई देरी न हो, इसलिए मैं आपको अपने वरिष्ठ साथी से जोड़ रही हूँ, जिनके पास आपकी सारी जानकारी है।',
    dealerAssigned: ({ caseId, dealer, contact, phone, eta, vehicleNo, trackingUrl }) =>
      `*${dealer}* ने आपकी request *${caseId}* कन्फ़र्म कर दी है और लगभग *${eta} मिनट* में आप तक पहुँच जाएँगे।\n\n👨‍🔧 टेक्नीशियन: ${contact} (${phone})${vehicleNo ? `\n🚚 गाड़ी नंबर: *${vehicleNo}*` : ''}${trackingUrl ? `\n📍 लाइव ट्रैक करें: ${trackingUrl}` : ''}`,
    reassigning: 'माफ़ कीजिए, पहले पार्टनर आपकी request नहीं ले पाए। मैं तुरंत अगला नज़दीकी उपलब्ध पार्टनर assign कर रही हूँ, और यहीं अपडेट दूँगी।',
    noDealer: 'हम आपके लिए सबसे नज़दीकी उपलब्ध सर्विस पार्टनर assign करने की प्रक्रिया में हैं। हमारी operations टीम स्वयं इसे देख रही है, और confirm होते ही मैं यहीं अपडेट दूँगी।',
    status_ON_THE_WAY: ({ caseId }) => `🚚 हमारे सर्विस पार्टनर आपकी ओर रास्ते में हैं (request ${caseId})। कृपया अपना फ़ोन चालू रखें।`,
    status_REACHED: ({ caseId }) => `📍 हमारे सिस्टम के अनुसार पार्टनर आपकी location पर पहुँच गए हैं (request ${caseId})। अगर वे अभी तक आपसे नहीं मिले हैं, तो कृपया मुझे यहीं बताइए।`,
    status_COMPLETED: ({ caseId }) =>
      `✅ हमारे पार्टनर ने request ${caseId} की सेवा पूरी होने का अपडेट दिया है। उम्मीद है सब कुछ आपकी संतुष्टि के अनुसार ठीक है।\n\n1 से 5 के पैमाने पर, आज मिली सहायता को आप कितनी रेटिंग देंगे?`,
    rateBtn: 'रेटिंग दें',
    rated: ({ name }) => `आपके फ़ीडबैक के लिए धन्यवाद${N(name, ' ')}। ${B.name} चुनने के लिए धन्यवाद। आपकी यात्रा सुरक्षित हो। 🙏`,
    caseCreatedEta: ({ caseId, eta }) =>
      `✅ धन्यवाद। मैंने आपकी service request दर्ज कर दी है। आपका reference नंबर *${caseId}* है।\n\nलगभग *${eta} मिनट* में सहायता आप तक पहुँच जानी चाहिए। पार्टनर confirm होते ही उनकी जानकारी और लाइव ट्रैकिंग लिंक आपको यहीं मिल जाएगा।\n\nतब तक, आपकी सुरक्षा के लिए, कृपया किसी सुरक्षित जगह पर प्रतीक्षा करें और अपना फ़ोन चालू रखें।`,
    trackingLink: ({ url }) => `📍 अपने पार्टनर को लाइव यहाँ ट्रैक करें: ${url}`,
    arrivalQ: ({ caseId }) => `📍 हमारे पार्टनर ने अपडेट किया है कि वे आपकी location पर पहुँच गए हैं (request ${caseId})। क्या वे आपके पास पहुँच गए हैं?`,
    btnArrivedYes: 'हाँ, पहुँच गए',
    btnArrivedNo: 'नहीं, अभी नहीं',
    arrivedThanks: 'Confirm करने के लिए धन्यवाद। पार्टनर काम शुरू करने से पहले आपकी गाड़ी की जाँच करके उसकी स्थिति दर्ज करेंगे।',
    arrivedNo: 'इसके लिए माफ़ी चाहती हूँ। मैंने पार्टनर को तुरंत आपको कॉल करने के लिए कहा है, और मेरे वरिष्ठ साथी अभी उनसे यह चेक कर रहे हैं।',
    completedInfo: ({ caseId }) => `✅ आपकी request ${caseId} पूरी हो गई है। कोई और मदद चाहिए हो तो यहीं लिख दीजिए।`,
    closureQ: ({ caseId }) => `✅ हमारे पार्टनर ने request ${caseId} की सेवा पूरी होने का अपडेट दिया है। क्या अब आपकी गाड़ी ठीक चल रही है?`,
    btnResolvedYes: 'हाँ, सब ठीक है',
    btnResolvedNo: 'नहीं, अभी भी दिक्कत है',
    resolvedNo: 'माफ़ कीजिए कि समस्या अभी हल नहीं हुई। मैंने इसे अपने वरिष्ठ साथी के साथ दोबारा खोल दिया है, जिनके पास आपकी सारी जानकारी है और वे जल्द ही आपसे संपर्क करेंगे।',
    feedbackQ: 'धन्यवाद! एक आख़िरी सवाल — क्या कुछ ऐसा है जो हम और बेहतर कर सकते थे? आप यहाँ लिख सकते हैं, या Skip दबाएँ।',
    btnSkip: 'Skip',
    feedbackThanks: ({ name }) => `धन्यवाद${N(name, ' ')} — आपका फ़ीडबैक सीधे हमारी सर्विस टीम तक जाता है। आपकी यात्रा सुरक्षित हो। 🙏`,
    etaBreach: ({ eta, reassigned }) =>
      reassigned
        ? `देरी के लिए सच में माफ़ी चाहती हूँ। मैंने आप तक जल्दी पहुँचने के लिए दूसरा पार्टनर assign कर दिया है${eta ? ` — वे लगभग *${eta} मिनट* में आपके पास होंगे` : ''}। मैं यहीं अपडेट देती रहूँगी।`
        : `हमारे पार्टनर को थोड़ी देर हो रही है, इसके लिए माफ़ी चाहती हूँ। मैंने अभी उनसे बात की है — वे लगभग *${eta} मिनट* में पहुँच जाएँगे। मैं यहीं अपडेट देती रहूँगी।`,
    escalated: 'अब मेरे वरिष्ठ साथी स्वयं आपकी request देख रहे हैं। उनके पास आपकी सारी जानकारी है, आपको कुछ दोहराना नहीं पड़ेगा।',
    callDroppedWeb: ({ caseId }) =>
      caseId
        ? `लगता है कॉल कट गई। चिंता न करें — आपकी request *${caseId}* वहीं से आगे चल रही है। यहाँ कभी भी लिखें, या दोबारा बात करने के लिए 📞 दबाएँ।`
        : 'लगता है कॉल कट गई। चिंता न करें — आपकी जानकारी मेरे पास है। आगे बढ़ने के लिए यहाँ लिखें, या दोबारा बात करने के लिए 📞 दबाएँ।',
    callDropped: ({ caseId }) =>
      caseId
        ? `लगता है कॉल कट गई। चिंता न करें — आपकी request *${caseId}* वहीं से आगे चल रही है। आप यहाँ कभी भी जवाब दे सकते हैं, या हम जल्द ही आपको वापस कॉल करेंगे।`
        : 'लगता है कॉल कट गई। चिंता न करें — आपकी जानकारी मेरे पास है, हम वहीं से आगे बढ़ेंगे। यहाँ जवाब दें, या हम जल्द ही आपको वापस कॉल करेंगे।',
    locationLink: ({ url }) => `📍 कृपया अपनी सही location शेयर करें ताकि हम सही जगह पर सहायता भेज सकें:\n${url}\n\nया 📎 → Location → Send your current location दबाएँ।`,
    locationThanks: ({ address }) => `धन्यवाद, मुझे आपकी location मिल गई है: *${address}*। कृपया कॉल पर बने रहें।`,
    trackNone: 'अभी आपकी कोई खुली request नहीं दिख रही।',
    trackHeader: 'आपकी खुली requests:',
    outOfScope: `मैं ${B.name} रोडसाइड असिस्टेंस में सहायता करती हूँ — request दर्ज करना, स्टेटस देखना या हमारी सेवाओं से जुड़े सवाल। क्या आपकी गाड़ी के साथ कोई समस्या है जिसमें मैं मदद कर सकूँ?`,
    handoffQueued: 'आपको सबसे अच्छी सहायता मिले, इसलिए मैं आपको अपने वरिष्ठ साथी से जोड़ रही हूँ। मैंने आपकी सारी जानकारी साझा कर दी है, आपको कुछ दोहराना नहीं पड़ेगा। कृपया इसी चैट पर बने रहें।',
    agentJoined: ({ agent }) => `👩‍💼 ${B.name} से *${agent}* चैट में जुड़ गई हैं।`,
    agentClosed: `${B.name} चुनने के लिए धन्यवाद। मेरे साथी ने यह चैट बंद कर दी है; कुछ और चाहिए तो बस *hi* लिखें। आपकी यात्रा सुरक्षित हो। 🙏`,
    backToBot: `अब आप फिर से *${B.botName}* (वर्चुअल असिस्टेंट) के साथ हैं। क्या मैं आपकी किसी और बात में सहायता कर सकती हूँ?`,
    cancelled: 'ज़रूर, मैंने वह request रद्द कर दी है। कभी भी मदद चाहिए तो बस *hi* लिखें। आपकी यात्रा सुरक्षित हो।',
    confirmCancel: 'क्या मैं कन्फ़र्म कर लूँ कि आप यह request *रद्द* करना चाहते हैं? अब तक दी गई जानकारी हटा दी जाएगी।',
    btnYesCancel: 'हाँ, रद्द करें',
    btnNoContinue: 'नहीं, जारी रखें',
    smalltalk: ({ name }) => `${B.name} चुनने के लिए धन्यवाद${N(name, ' ')}। आप निश्चिंत रहें, हम आपकी request पर लगातार नज़र रखे हुए हैं। आपकी यात्रा सुरक्षित हो। 🙏`,
    resume: 'धन्यवाद। अब आपकी request पर वापस चलते हैं:',
    anythingElse: ({ name }) => `क्या मैं आपकी किसी और बात में सहायता कर सकती हूँ${N(name, ' ')}?`,
    error: 'माफ़ कीजिए, मेरी तरफ़ से कुछ गड़बड़ हो गई। कृपया एक बार फिर कोशिश करें, या *agent* लिखें, मैं आपको अपने साथी से जोड़ दूँगी।',
    tooManyFailures: 'माफ़ कीजिए, आपका नंबर वेरिफ़ाई नहीं हो पाया। आपको सबसे अच्छी सहायता मिले, इसलिए मैं आपको अपने वरिष्ठ साथी से जोड़ रही हूँ।',
    langSet: 'धन्यवाद। अब हम *हिंदी* में बात करेंगे। भाषा आप कभी भी मेन्यू से बदल सकते हैं।',
    ack: ['धन्यवाद।', 'ठीक है।', 'शुक्रिया।', '', ''],
    notUnderstood: 'माफ़ कीजिए, मैं ठीक से समझ नहीं पाई।',
    locationNotReceived: 'धन्यवाद। आपकी location अभी तक मुझे नहीं मिली 📍 क्या आप कृपया नीचे *लोकेशन भेजें* बटन दबाकर, फ़ोन पूछे तो location की अनुमति दे सकते हैं? आप पास के landmark के साथ पूरा पता भी लिख सकते हैं (जैसे _सेक्टर 44, हुडा सिटी सेंटर के पास, गुड़गांव_)।',
    hazardAdvice: 'बताने के लिए धन्यवाद। आपकी सुरक्षा के लिए, कृपया hazard lights ऑन करें और चलते ट्रैफ़िक से सुरक्षित दूरी पर रहें।',
    concern_highway: 'आपकी सुरक्षा के लिए, कृपया hazard lights ऑन करें, और अगर बाहर निकलना सुरक्षित हो तो चलते ट्रैफ़िक से दूर, crash barrier के पीछे प्रतीक्षा करें।',
    concern_angry: ({ name }) => `इसके लिए मुझे सच में खेद है${N(name, ' ')}। मैं अभी ख़ुद इसे देख रही हूँ।`,
    concern_scared: ({ name }) =>
      `आप चिंता मत कीजिए${N(name, ' ')}, मैं आपके साथ हूँ और आपकी request priority पर है। Hazard lights ऑन रखें, दरवाज़े लॉक रखें और किसी अनजान व्यक्ति के लिए दरवाज़ा न खोलें। अगर कभी भी असुरक्षित लगे, तो कृपया *112* पर कॉल करें।`,
    concern_urgent: ({ name }) => `मैं इसे जल्दी पूरा करती हूँ${N(name, ' ')}: बस दो-तीन सवाल, ताकि पहली बार में ही सही मदद पहुँचे।`,
    angerStatus: ({ status }) => `अभी की स्थिति यह है: ${status}। मैं इस पर लगातार नज़र रख रही हूँ, और जैसे ही कुछ बदलेगा, आपको यहीं अगला अपडेट मिलेगा।`,
    angerNoCase: 'मैं जल्द से जल्द आप तक मदद पहुँचाती हूँ।',
    abuseBoundary: ({ name }) => `${name ? `${name}, ` : ''}मैं आपकी पूरी मदद करना चाहती हूँ, और यह तभी अच्छे से कर पाऊँगी जब हम आपस में सम्मान से बात करें।`,
    abuseHandover: ({ name }) => `${name ? `${name}, ` : ''}आपकी बात सही व्यक्ति तक पहुँचे, इसलिए मैं आपको अपने वरिष्ठ साथी से जोड़ रही हूँ।`,
    threat: ({ name }) =>
      `मुझे सच में खेद है${N(name, ' ')}। अपना अनुभव शेयर करना पूरी तरह आपका अधिकार है। मैं इसे ठीक करवाना चाहती हूँ, इसलिए मैं आपको अपने वरिष्ठ साथी से जोड़ रही हूँ, जो औपचारिक शिकायत दर्ज करके आगे बढ़ाएँगे।`,
    compensation: ({ name }) =>
      `मुझे सच में खेद है${N(name, ' ')}। आपको जो सेवा मिलनी चाहिए थी, यह उससे बहुत कम है। मुआवज़े का निर्णय लेने का अधिकार मेरे पास नहीं है, इसलिए मैं आपको अपने वरिष्ठ साथी से जोड़ रही हूँ, जो आपकी शिकायत दर्ज करके इसे आपके साथ देखेंगे।`,
    extraMoney: ({ name }) =>
      `बताने के लिए धन्यवाद${N(name, ' ')}। कृपया ऐसा कोई भी अतिरिक्त भुगतान न करें जिसके बारे में ${B.name} ने आपको नहीं बताया है। मैं आपको तुरंत अपने वरिष्ठ साथी से जोड़ रही हूँ, जो इसे जाँचेंगे।`,
    misconduct: ({ name }) => `मुझे सच में खेद है${N(name, ' ')}, ऐसा नहीं होना चाहिए था। मैं आपको तुरंत अपने वरिष्ठ साथी से जोड़ रही हूँ, जो इसे स्वयं देखेंगे।`,
    unsafePartner: ({ name }) =>
      `आपकी सुरक्षा सबसे पहले है${N(name, ' ')}। अगर आपको ख़तरा महसूस हो, तो कृपया अभी *112* पर कॉल करें और किसी सुरक्षित, भीड़ वाली जगह पर रहें। मैं आपको तुरंत अपने वरिष्ठ साथी से जोड़ रही हूँ, और आपको उस पार्टनर के साथ आगे नहीं बढ़ना पड़ेगा।`,
    unwell: ({ name }) =>
      `यह जानकर खेद है कि आपकी तबियत ठीक नहीं है${N(name, ' ')}। कृपया अभी *112* पर कॉल करें। हो सके तो छाँव में या किसी सुरक्षित जगह बैठ जाइए और थोड़ा पानी पी लीजिए। मैं आपको अपने वरिष्ठ साथी से जोड़ रही हूँ, जो आपके साथ रहेंगे और गाड़ी की सहायता की व्यवस्था करेंगे।`,
    safetyInterrupt: ({ name }) =>
      `यह जानकर मुझे बहुत खेद है${N(name, ' ')}। आपकी सुरक्षा हमारी पहली प्राथमिकता है। कृपया तुरंत *112* पर कॉल करें — चिकित्सा, पुलिस या फ़ायर सहायता के लिए — और अगर सुरक्षित हो, तो गाड़ी से दूर हट जाएँ। मैं आपको अपने वरिष्ठ साथी से जोड़ रही हूँ, जो इस चैट पर आपके साथ रहेंगे और गाड़ी की सहायता की व्यवस्था करेंगे।`,
    safeRelief: 'अच्छी बात है कि सब सुरक्षित हैं। सावधानी के तौर पर, कृपया hazard lights ऑन करें और चलते ट्रैफ़िक से सुरक्षित दूरी पर रहें।',
    robot: ({ name }) =>
      `जी हाँ${N(name, ' ')}, मैं *${B.botName}* हूँ, ${B.name} की वर्चुअल असिस्टेंट। मैं अभी आपकी रोडसाइड सहायता की व्यवस्था कर सकती हूँ, और अगर आप कभी भी किसी व्यक्ति से बात करना चाहें, तो बस बताइए, मैं तुरंत जोड़ दूँगी।`,
    recording: 'यह चैट गुणवत्ता और सेवा के लिए सुरक्षित रखी जाती है, और आपकी जानकारी केवल आपकी सहायता की व्यवस्था और ट्रैकिंग के लिए इस्तेमाल होती है।',
    minimalPath: ({ name }) => `बिल्कुल${N(name, ' ')}। सिर्फ़ वही छोटे सवाल जिनसे तय होता है कि क्या भेजना है — जवाब टैप कीजिए, फिर मैं तुरंत मदद भेजती हूँ।`,
    driving: ({ name }) => `${name ? `${name}, ` : ''}आपकी सुरक्षा के लिए, कृपया पहले गाड़ी को किसी सुरक्षित जगह किनारे रोक लीजिए और hazard lights ऑन कर दीजिए। रुकने के बाद मुझे मैसेज कीजिए, मैं यहीं हूँ।`,
    unsupportedLanguage: `I'm sorry, I can assist in English or Hindi. I'm connecting you to my colleague, who will help you further.\nमाफ़ कीजिए, मैं English या हिंदी में सहायता कर सकती हूँ। मैं आपको अपने साथी से जोड़ रही हूँ।`,
    // Playbook probing
    probeFreeText: 'कृपया कुछ शब्दों में बताइए कि आपको क्या दिख रहा है — किसी को भेजने से पहले एक एक्सपर्ट इसे देखेंगे।',
    probeHandoff: 'मैं आपको अभी अपनी साथी से जोड़ रही हूँ। उन्हें आपकी बताई सारी जानकारी मिल गई है, आपको कुछ दोहराना नहीं पड़ेगा।',
    selfHarm: 'मुझे बहुत अफ़सोस है कि आप ऐसा महसूस कर रहे हैं। आप अकेले नहीं हैं — मैं आपको अभी एक प्रशिक्षित साथी से जोड़ रही हूँ। आप Tele-MANAS हेल्पलाइन *14416* (मुफ़्त, 24×7) पर भी कॉल कर सकते हैं।',
    pbPhoneFix: () => 'अच्छा है कि अब यह ठीक चल रही है। किसी technician की ज़रूरत नहीं है। दोबारा हो तो मुझे मैसेज कीजिए, मैं तुरंत मदद करूँगी।',
    pbReferral: () => `आपने जो बताया, उसके हिसाब से गाड़ी धीरे-धीरे पास के workshop तक ले जाना safe है — tow या technician की ज़रूरत नहीं।रास्ते में कुछ बिगड़े तो safe जगह रुकिए और मुझे मैसेज कीजिए।`,
    pbCoverage: ({ reg, status, till }) => `*${reg}* का आपका प्लान *${status}* है${till && till !== '-' ? ` (${till} तक)` : ''}। इसमें battery jump start, flat tyre, fuel delivery, चाबी सहायता और towing जैसी रोडसाइड मदद शामिल है।`,
    pbNothingToCancel: 'मुझे cancel करने के लिए कोई खुली request नहीं दिख रही।',
    pbCancelled: ({ caseId }) => `हो गया — request *${caseId}* cancel कर दी गई है और पार्टनर को बता दिया गया है।`,
    pbCancelledFixed: ({ caseId }) => `अच्छा हुआ कि गाड़ी स्टार्ट हो गई। Request *${caseId}* cancel कर दी है। अगर कोई warning light अभी भी जल रही हो, तो जल्द dealer से check करवा लीजिए।`,
    pbPolice: 'पुलिस के पास रुकी, impound या चोरी हुई गाड़ी पहले पुलिस से release होनी चाहिए। Release होते ही मुझे मैसेज कीजिए, मैं तुरंत मदद भेजूँगी।',
    pbEnquiry: ({ outcome }) => `इसके लिए (${outcome}) रोडसाइड मदद की ज़रूरत नहीं — कृपया अपने dealer या insurer की customer care से संपर्क करें। क्या अभी गाड़ी में कोई दिक्कत है?`,
    secondMiss: 'माफ़ कीजिए, मैं ठीक से समझ नहीं पाई। आपको सबसे अच्छी सहायता मिले, इसलिए मैं आपको अपने वरिष्ठ साथी से जोड़ रही हूँ। मैंने आपकी बताई सारी जानकारी साझा कर दी है, आपको कुछ दोहराना नहीं पड़ेगा।',
    langChange: 'भाषा बदलें',
    ratingWords: ['', 'खराब', 'ठीक-ठाक', 'अच्छा', 'बहुत अच्छा', 'शानदार'],
  },
};

/** Language picker: bilingual on purpose — it is shown before a language is known. */
export const LANGUAGES = [
  { id: 'LANG:en', title: 'English' },
  { id: 'LANG:hi', title: 'हिंदी (Hindi)' },
];
export const chooseLanguageText = `Welcome to *${B.name}* 👋\nPlease choose your language.\n\nकृपया अपनी भाषा चुनें।`;

export function t(lang, key, vars = {}) {
  const v = strings[lang]?.[key] ?? strings.en[key];
  if (v === undefined) return key;
  return typeof v === 'function' ? v(vars) : v;
}

/** Service names for cases from the RSA API (service.code = the API's issue key). */
export const SERVICE_LABEL = {
  en: { battery: 'Battery jump start', tyre: 'Flat tyre', breakdown: 'Breakdown assistance', accident: 'Accident assistance', fuel: 'Fuel delivery', key: 'Key lockout', other: 'Breakdown assistance' },
  hi: { battery: 'बैटरी जंप स्टार्ट', tyre: 'पंचर / फ्लैट टायर', breakdown: 'ब्रेकडाउन सहायता', accident: 'एक्सीडेंट सहायता', fuel: 'फ्यूल डिलीवरी', key: 'चाबी सहायता', other: 'ब्रेकडाउन सहायता' },
};

export const STATUS_LABEL = {
  en: {
    REGISTERED: 'Registered',
    DEALER_ASSIGNED: 'Partner assigned',
    ON_THE_WAY: 'On the way',
    REACHED: 'Reached',
    TOWING: 'Towing to drop location',
    AT_DROP: 'At drop location',
    COMPLETED: 'Completed',
    UNASSIGNED: 'Assigning manually',
    CANCELLED: 'Cancelled',
  },
  hi: {
    REGISTERED: 'दर्ज',
    DEALER_ASSIGNED: 'पार्टनर असाइन',
    ON_THE_WAY: 'रास्ते में',
    REACHED: 'पहुँच गया',
    TOWING: 'ड्रॉप लोकेशन की ओर टो हो रही है',
    AT_DROP: 'ड्रॉप लोकेशन पर',
    COMPLETED: 'पूरा',
    UNASSIGNED: 'मैन्युअल असाइनमेंट',
    CANCELLED: 'रद्द',
  },
};
