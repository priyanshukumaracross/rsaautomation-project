/* English / हिंदी — dictionary and DOM translator ported verbatim from the vendor prototype.
   The app renders in English; when Hindi is selected every text node is translated in place.
   Customer data (names, addresses, plates) and the VCRF document are left as they are. */
let LANG = "en";
try { LANG = localStorage.getItem("aa_vendor_lang") || "en"; } catch (e) {}
export const getLang = () => LANG;
export const LOC = () => (LANG === "hi" ? "hi-IN" : "en-IN");
const HI = {
/* login & session */
'Partner app':'पार्टनर ऐप','Log in to receive roadside cases':'रोडसाइड केस पाने के लिए लॉग इन करें','For registered Across Assist service partners only.':'केवल पंजीकृत Across Assist सर्विस पार्टनर के लिए।',
'Vendor ID or registered mobile':'वेंडर ID या पंजीकृत मोबाइल','Password':'पासवर्ड','Enter password':'पासवर्ड डालें','e.g. VND-1042':'जैसे VND-1042','Show password':'पासवर्ड दिखाएं','Hide password':'पासवर्ड छिपाएं',
'Remember me':'मुझे याद रखें','Forgot password?':'पासवर्ड भूल गए?','Log in':'लॉग इन करें','Prototype — login is simulated. Use a demo login from the panel on the left.':'प्रोटोटाइप — लॉग इन सिम्युलेटेड है। बाईं ओर दिए डेमो लॉग इन का उपयोग करें।',
'Enter your Vendor ID or registered mobile number.':'अपना वेंडर ID या पंजीकृत मोबाइल नंबर डालें।','Enter your password.':'अपना पासवर्ड डालें।',
'Too many failed attempts. Your account is locked for 15 minutes. Reset your password or call partner support on 0120-4501405.':'बहुत अधिक गलत प्रयास। आपका खाता 15 मिनट के लिए लॉक है। पासवर्ड रीसेट करें या पार्टनर सपोर्ट 0120-4501405 पर कॉल करें।',
'Reset your password':'अपना पासवर्ड रीसेट करें',"We'll send a reset link by SMS to the mobile number registered with your Vendor ID.":'हम आपके वेंडर ID से पंजीकृत मोबाइल नंबर पर SMS द्वारा रीसेट लिंक भेजेंगे।',
'Vendor ID':'वेंडर ID',"We couldn't find that Vendor ID.":'यह वेंडर ID नहीं मिला।','Send reset link':'रीसेट लिंक भेजें',"Can't access your registered mobile? Call partner support on 0120-4501405.":'पंजीकृत मोबाइल उपलब्ध नहीं है? पार्टनर सपोर्ट 0120-4501405 पर कॉल करें।',
'Your session has expired for security. Log in again — any running case timers continued on the server.':'सुरक्षा के लिए आपका सेशन समाप्त हो गया है। फिर से लॉग इन करें — चल रहे केस टाइमर सर्वर पर जारी रहे।',
'Language':'भाषा','App language':'ऐप की भाषा','भाषा चुनें':'भाषा चुनें','Tap to turn on sound alerts for new cases':'नए केस की साउंड अलर्ट चालू करने के लिए टैप करें',
/* nav */
'Home':'होम','Cases':'केस','Alerts':'अलर्ट','Profile':'प्रोफ़ाइल','Main':'मुख्य','Profile and settings':'प्रोफ़ाइल और सेटिंग्स','Notifications':'सूचनाएं',
/* home */
"You're online":'आप ऑनलाइन हैं',"You're offline":'आप ऑफ़लाइन हैं','Receiving new cases from Across Assist':'Across Assist से नए केस मिल रहे हैं',"You won't be assigned new cases":'आपको नए केस नहीं दिए जाएंगे','Available for new cases':'नए केस के लिए उपलब्ध',
'Needs your action':'आपकी कार्रवाई ज़रूरी','Waiting for new cases':'नए केस का इंतज़ार',"Keep the app open. You'll hear a chime and get 5 minutes to accept when a case is assigned.":'ऐप खुला रखें। केस मिलने पर घंटी बजेगी और स्वीकार करने के लिए 5 मिनट मिलेंगे।',
'Go online to start receiving roadside cases.':'रोडसाइड केस पाने के लिए ऑनलाइन जाएं।',"Today's performance":'आज का प्रदर्शन','Completed today':'आज पूरे हुए','Acceptance rate':'स्वीकृति दर','Avg dispatch time':'औसत डिस्पैच समय','SLA compliance':'SLA अनुपालन','Target: under 10 min':'लक्ष्य: 10 मिनट से कम',
'Case overview':'केस सारांश','Today':'आज','7 days':'7 दिन','30 days':'30 दिन','All time':'सभी समय','Period':'अवधि','New cases received':'प्राप्त नए केस','Awaiting acceptance':'स्वीकृति लंबित','Accepted · awaiting dispatch':'स्वीकृत · डिस्पैच लंबित','Vehicles dispatched':'भेजे गए वाहन','Cases in progress':'प्रगति में केस','Cases completed':'पूरे हुए केस','Cases cancelled or reassigned':'रद्द या पुनः आवंटित केस',
'Awaiting, accepted and in-progress show live counts. Others cover the selected period.':'लंबित, स्वीकृत और प्रगति वाले केस लाइव गिनती दिखाते हैं। बाकी चुनी गई अवधि के हैं।',
'New case · respond now':'नया केस · अभी जवाब दें','Review & accept':'देखें और स्वीकारें','Accepted · dispatch a vehicle':'स्वीकृत · वाहन भेजें','Case is reassigned if not dispatched in time':'समय पर न भेजने पर केस किसी और को दे दिया जाएगा','Dispatch':'डिस्पैच',
'VCRF pending':'VCRF लंबित','Complete the VCRF':'VCRF पूरा करें','Respond before going offline.':'ऑफ़लाइन जाने से पहले जवाब दें।','Respond to the pending case before going offline.':'ऑफ़लाइन जाने से पहले लंबित केस का जवाब दें।',
"You're online. New cases will come to you.":'आप ऑनलाइन हैं। नए केस आपको मिलेंगे।',"You're offline. Active cases continue as normal.":'आप ऑफ़लाइन हैं। सक्रिय केस सामान्य रूप से जारी रहेंगे।','You are offline, so the bot skipped you for this case.':'आप ऑफ़लाइन हैं, इसलिए बॉट ने यह केस आपको नहीं दिया।',
/* offer */
'New case assigned':'नया केस आवंटित','to accept':'स्वीकार करने को','Time left to accept':'स्वीकार करने का बचा समय','Back to home (timer keeps running)':'होम पर जाएं (टाइमर चलता रहेगा)','Only 30 seconds remaining! Please accept or reject this case immediately.':'केवल 30 सेकंड बचे हैं! कृपया इस केस को तुरंत स्वीकार या अस्वीकार करें।',
'Incident location':'घटना स्थल','Vehicle location':'वाहन का स्थान','Drop location':'ड्रॉप स्थान','Open in Google Maps':'Google Maps में खोलें','Map preview · Google Maps with API key':'मैप प्रीव्यू · API key के साथ Google Maps','Case details':'केस विवरण','Case ID':'केस ID','Service':'सेवा','Case created':'केस बना','Assigned to you':'आपको आवंटित','Plan benefit':'प्लान लाभ','covered':'कवर है',
'Breakdown / incident description':'खराबी / घटना का विवरण','Customer remarks':'ग्राहक की टिप्पणी','Booked on WhatsApp':'WhatsApp पर बुक','Booked via AI chat':'AI चैट से बुक','Chat updates':'चैट अपडेट','The customer gets your status updates (accepted, on the way, reached, completed) in their chat automatically.':'आपके स्टेटस अपडेट (स्वीकार, रास्ते में, पहुँचे, पूरा) ग्राहक को चैट में अपने-आप भेजे जाते हैं।',"Customer's report (AI assistant)":'ग्राहक की रिपोर्ट (AI असिस्टेंट)','Summary':'सारांश','Customer may be in danger — reach them first.':'ग्राहक खतरे में हो सकता है — पहले उन तक पहुँचें।','Customer':'ग्राहक','Vehicle':'वाहन','Full number shown after you accept':'स्वीकार करने के बाद पूरा नंबर दिखेगा','Reject':'अस्वीकार','Accept case':'केस स्वीकारें',
'Reject this case?':'यह केस अस्वीकार करें?','The bot will reassign it to the next nearest partner straight away. Tell us why so we can route better.':'बॉट इसे तुरंत अगले नज़दीकी पार्टनर को दे देगा। कारण बताएं ताकि हम बेहतर रूटिंग कर सकें।','Reject case':'केस अस्वीकार करें','Go back':'वापस जाएं',
'No vehicle available right now':'अभी कोई वाहन उपलब्ध नहीं','Incident location is too far':'घटना स्थल बहुत दूर है','Driver not available':'ड्राइवर उपलब्ध नहीं','Service type not supported':'यह सेवा उपलब्ध नहीं','Other':'अन्य',
'Case accepted. Dispatch a vehicle within 10 minutes.':'केस स्वीकार किया। 10 मिनट के अंदर वाहन भेजें।','Case rejected. Across Assist will reassign it.':'केस अस्वीकार किया। Across Assist इसे किसी और को देगा।',
/* dispatch */
'Case accepted':'केस स्वीकृत','Dispatch vehicle within':'वाहन भेजने का समय','Strict SLA: if no vehicle is dispatched in 10 minutes, the case is automatically reassigned to another partner.':'सख्त SLA: 10 मिनट में वाहन न भेजने पर केस अपने आप दूसरे पार्टनर को दे दिया जाएगा।',
'URGENT: Only 1 minute remaining to dispatch the vehicle. Failure to dispatch within the stipulated time will result in the case being reassigned to another service partner.':'अत्यावश्यक: वाहन भेजने के लिए केवल 1 मिनट बचा है। तय समय में वाहन न भेजने पर केस किसी अन्य सर्विस पार्टनर को दे दिया जाएगा।',
'Service requirement':'सेवा की आवश्यकता','Incident description':'घटना का विवरण','Vehicle & driver details':'वाहन और ड्राइवर का विवरण','Shared with Across Assist and the customer when you dispatch.':'डिस्पैच करने पर Across Assist और ग्राहक के साथ साझा होगा।',
'Vehicle type *':'वाहन का प्रकार *','Vehicle number *':'वाहन नंबर *','Driver name *':'ड्राइवर का नाम *','Driver mobile *':'ड्राइवर मोबाइल *','Full name':'पूरा नाम','10-digit number':'10 अंकों का नंबर','e.g. HR 55 AB 2291':'जैसे HR 55 AB 2291','suggested for this case':'इस केस के लिए सुझाया गया','Dispatching from':'यहाँ से भेजा जा रहा है','Fleet location':'फ़्लीट स्थान',
'Choose the vehicle type you are sending':'भेजे जा रहे वाहन का प्रकार चुनें','Enter the vehicle registration number, e.g. HR 55 AB 2291':'वाहन रजिस्ट्रेशन नंबर डालें, जैसे HR 55 AB 2291',"Enter the driver's full name (letters only)":'ड्राइवर का पूरा नाम डालें (केवल अक्षर)','Enter a valid 10-digit mobile number':'सही 10 अंकों का मोबाइल नंबर डालें',
'Customer vehicle':'ग्राहक का वाहन',"Can't dispatch? Release this case":'वाहन नहीं भेज सकते? केस छोड़ें','DISPATCH VEHICLE':'वाहन भेजें','Dispatch now?':'अभी भेजें?','Live GPS tracking starts as soon as you dispatch. Across Assist and the customer will see the vehicle on the map.':'डिस्पैच करते ही लाइव GPS ट्रैकिंग शुरू होगी। Across Assist और ग्राहक मैप पर वाहन देखेंगे।','Confirm dispatch':'डिस्पैच की पुष्टि करें','Edit details':'विवरण बदलें',
'Release this case?':'यह केस छोड़ें?','Releasing after accepting affects your acceptance score. The case goes back to the bot for reassignment immediately.':'स्वीकार करने के बाद छोड़ने से आपका स्वीकृति स्कोर प्रभावित होता है। केस तुरंत बॉट को पुनः आवंटन के लिए वापस जाएगा।','Release case':'केस छोड़ें',
'Vehicle broke down':'वाहन खराब हो गया','Driver became unavailable':'ड्राइवर उपलब्ध नहीं रहा','Customer asked to cancel':'ग्राहक ने रद्द करने को कहा','Case released for reassignment.':'केस पुनः आवंटन के लिए छोड़ा गया।','Vehicle dispatched. Live tracking has started.':'वाहन भेजा गया। लाइव ट्रैकिंग शुरू हो गई है।',
'RSR':'RSR','Roadside repair (on-spot)':'रोडसाइड मरम्मत (मौके पर)','2-wheeler flatbed':'2-पहिया फ्लैटबेड','Under-lift':'अंडर-लिफ़्ट','4-wheeler flatbed':'4-पहिया फ्लैटबेड','4-wheeler zero-degree flatbed':'4-पहिया ज़ीरो-डिग्री फ्लैटबेड','Mini truck':'मिनी ट्रक',
/* trip */
'LIVE · Location shared':'लाइव · लोकेशन साझा','ETA':'पहुँचने का समय','Drop in':'ड्रॉप में','Distance':'दूरी','Navigate':'नेविगेट','Google Maps placeholder':'Google Maps प्लेसहोल्डर','Arrived':'पहुँच गए','Back to home':'होम पर जाएं',
'Vehicle dispatched':'वाहन भेजा गया','Start the trip when the vehicle leaves your yard.':'वाहन यार्ड से निकलते ही ट्रिप शुरू करें।','On the way to incident':'घटना स्थल के रास्ते में','Customer can see you on the map.':'ग्राहक आपको मैप पर देख सकते हैं।','At the incident location':'घटना स्थल पर','Inspect the vehicle and fill the VCRF.':'वाहन की जाँच करें और VCRF भरें।',
'On the way to drop location':'ड्रॉप स्थान के रास्ते में','Customer is tracking the tow.':'ग्राहक टोइंग को ट्रैक कर रहे हैं।','At the drop location':'ड्रॉप स्थान पर','Verify the vehicle and complete the VCRF drop section.':'वाहन की जाँच करें और VCRF का ड्रॉप भाग पूरा करें।',
'Status progress':'स्टेटस प्रगति',"You've arrived. Swipe below to update the status.":'आप पहुँच गए हैं। स्टेटस अपडेट करने के लिए नीचे स्वाइप करें।','Heading to incident':'घटना स्थल की ओर','Heading to drop':'ड्रॉप स्थान की ओर','You are at':'आप यहाँ हैं','Call driver':'ड्राइवर को कॉल करें',
'Case details & timeline':'केस विवरण और टाइमलाइन','Swipe right to update · customer is notified':'अपडेट के लिए दाएं स्वाइप करें · ग्राहक को सूचना जाएगी','Swipe the button to the right to confirm.':'पुष्टि के लिए बटन को दाईं ओर स्वाइप करें।','Complete case':'केस पूरा करें',
'Case assigned to you':'केस आपको आवंटित','Reached incident location':'घटना स्थल पर पहुँचे','Reached drop location':'ड्रॉप स्थान पर पहुँचे','Case completed':'केस पूरा हुआ','Not applicable — on-spot service':'लागू नहीं — मौके पर सेवा',
'Keep driving':'चलते रहें','Mark reached anyway':'फिर भी पहुँचा हुआ मार्क करें','VCRF is now unlocked. Fill it any time from here on.':'VCRF अब खुल गया है। अब से कभी भी भरें।','Case completed. The VCRF is still pending — you can fill it from the case.':'केस पूरा हुआ। VCRF अभी बाकी है — आप इसे केस से भर सकते हैं।',
'You have arrived. Swipe to mark “Reached incident location”.':'आप पहुँच गए हैं। “घटना स्थल पर पहुँचे” मार्क करने के लिए स्वाइप करें।','You have arrived. Swipe to mark “Reached drop location”.':'आप पहुँच गए हैं। “ड्रॉप स्थान पर पहुँचे” मार्क करने के लिए स्वाइप करें।',
'Vehicle Condition Report (VCRF)':'वाहन स्थिति रिपोर्ट (VCRF)',"Unlocks when you mark “Reached incident location”. It won't hold up your status updates.":'“घटना स्थल पर पहुँचे” मार्क करने पर खुलेगा। इससे आपके स्टेटस अपडेट नहीं रुकेंगे।','Vehicle Condition Report':'वाहन स्थिति रिपोर्ट','Fill any time':'कभी भी भरें',
'Pickup section':'पिकअप भाग','Drop section & sign-off':'ड्रॉप भाग और साइन-ऑफ़','Saved':'सेव हो गया','Pending':'लंबित','VCRF generated':'VCRF बन गया','Shared with the customer · tap to view':'ग्राहक के साथ साझा · देखने के लिए टैप करें',
'Details, parts at pickup, incident & loading photos, pickup signatures':'विवरण, पिकअप पर पार्ट्स, घटना स्थल और लोडिंग की फ़ोटो, पिकअप हस्ताक्षर','Parts at drop, drop photos, drop signatures, terms & sign-off':'ड्रॉप पर पार्ट्स, ड्रॉप फ़ोटो, ड्रॉप हस्ताक्षर, शर्तें और साइन-ऑफ़','Details, parts, photos, signatures, terms & sign-off':'विवरण, पार्ट्स, फ़ोटो, हस्ताक्षर, शर्तें और साइन-ऑफ़',
/* done / cancelled */
'To accept':'स्वीकार में','To dispatch':'डिस्पैच में','Total time':'कुल समय','Status updates and GPS trail have been synced to Across Assist.':'स्टेटस अपडेट और GPS ट्रेल Across Assist को भेज दिए गए हैं।','Status updates and GPS trail have been synced to Across Assist and the VCRF has been shared with the customer.':'स्टेटस अपडेट और GPS ट्रेल Across Assist को भेज दिए गए हैं और VCRF ग्राहक के साथ साझा हो गया है।','Timeline':'टाइमलाइन',
'Case reassigned':'केस पुनः आवंटित','Case closed':'केस बंद','Assignment expired':'आवंटन समाप्त','Not active':'सक्रिय नहीं','Case':'केस',
'You did not accept or reject the case within 5 minutes, so the bot reassigned it to another partner. You can no longer accept this assignment.':'आपने 5 मिनट में केस स्वीकार या अस्वीकार नहीं किया, इसलिए बॉट ने इसे दूसरे पार्टनर को दे दिया। अब आप इसे स्वीकार नहीं कर सकते।',
'No vehicle was dispatched within 10 minutes of accepting, so the case has been reassigned to another partner. You can no longer dispatch against this assignment.':'स्वीकार करने के 10 मिनट में वाहन नहीं भेजा गया, इसलिए केस दूसरे पार्टनर को दे दिया गया। अब आप इस पर वाहन नहीं भेज सकते।',
'The customer cancelled the request.':'ग्राहक ने अनुरोध रद्द कर दिया।',"Timeouts lower your SLA compliance score. Keep the app open and sound on while you're online.":'समय-सीमा चूकने से आपका SLA स्कोर घटता है। ऑनलाइन रहते हुए ऐप खुला और आवाज़ चालू रखें।',
'Rejected by you':'आपने अस्वीकार किया','Not accepted within 5 minutes — reassigned':'5 मिनट में स्वीकार नहीं किया — पुनः आवंटित','Vehicle not dispatched within 10 minutes — reassigned':'10 मिनट में वाहन नहीं भेजा — पुनः आवंटित','Released by you before dispatch — reassigned':'डिस्पैच से पहले आपने छोड़ा — पुनः आवंटित','Cancelled by customer':'ग्राहक द्वारा रद्द',
'Case expired':'केस समाप्त','Case reassigned to another partner':'केस दूसरे पार्टनर को दिया गया','Only 30 seconds left!':'केवल 30 सेकंड बचे!','New case · tap to review':'नया केस · देखने के लिए टैप करें','respond now':'अभी जवाब दें','New':'नया','URGENT: 1 minute left to dispatch':'अत्यावश्यक: डिस्पैच के लिए 1 मिनट बचा',
/* cases */
'My cases':'मेरे केस','Search case ID, number plate, customer':'केस ID, नंबर प्लेट, ग्राहक खोजें','Search cases':'केस खोजें','Case status':'केस स्टेटस','Active':'सक्रिय','Completed':'पूरे','Cancelled':'रद्द','All assigned':'सभी आवंटित','Assigned':'आवंटित',
'All received':'सभी प्राप्त','Awaiting dispatch':'डिस्पैच लंबित','In progress':'प्रगति में','No active cases':'कोई सक्रिय केस नहीं','No matching cases':'कोई मिलता केस नहीं','Nothing here yet':'अभी यहाँ कुछ नहीं','New assignments will appear here and on Home.':'नए केस यहाँ और होम पर दिखेंगे।','Try a different case ID or number plate.':'कोई दूसरा केस ID या नंबर प्लेट आज़माएं।','Try a longer period.':'लंबी अवधि चुनें।',
'Rejected':'अस्वीकृत','Reassigned':'पुनः आवंटित','Released':'छोड़ा गया','VCRF ✓':'VCRF ✓','Route':'रूट','Incident':'घटना','Description':'विवरण','Dispatched':'भेजा गया','Status timeline':'स्टेटस टाइमलाइन','Back':'वापस',
/* alerts */
'Mark all read':'सभी पढ़े हुए मार्क करें','No alerts yet':'अभी कोई अलर्ट नहीं','New cases, SLA warnings and reassignments will show here.':'नए केस, SLA चेतावनियाँ और पुनः आवंटन यहाँ दिखेंगे।','Across Assist Partner · now':'Across Assist पार्टनर · अभी',
/* profile */
'Profile & settings':'प्रोफ़ाइल और सेटिंग्स','Vendor Type':'वेंडर प्रकार','Vendor Name':'वेंडर का नाम','City':'शहर','State':'राज्य','Geo Location':'जियो लोकेशन','Registered mobile':'पंजीकृत मोबाइल','GSTIN':'GSTIN','Network':'नेटवर्क',
'Services, vehicle types & fleet location':'सेवाएं, वाहन प्रकार और फ़्लीट स्थान','Available':'उपलब्ध','Not offered':'उपलब्ध नहीं','From the Across Assist vendor master. Contact your partner manager to update.':'Across Assist वेंडर मास्टर से। बदलाव के लिए अपने पार्टनर मैनेजर से संपर्क करें।',
'Alerts & sounds':'अलर्ट और आवाज़','Sound alerts':'साउंड अलर्ट','New case chime, 30-second and 1-minute SLA alarms':'नए केस की घंटी, 30-सेकंड और 1-मिनट SLA अलार्म','Play new-case chime':'नए केस की घंटी बजाएं','Play 30-second acceptance alarm':'30-सेकंड स्वीकृति अलार्म बजाएं','Play 1-minute dispatch alarm':'1-मिनट डिस्पैच अलार्म बजाएं',
'System notifications':'सिस्टम सूचनाएं','Allowed':'अनुमति है','Blocked in browser settings':'ब्राउज़र सेटिंग में ब्लॉक','Not enabled yet':'अभी चालू नहीं','Not supported in this browser':'इस ब्राउज़र में उपलब्ध नहीं',
'In the production app these alerts arrive as high-priority push notifications that sound even when the phone is locked. In this browser prototype, keep the page open.':'असली ऐप में ये अलर्ट हाई-प्रायोरिटी पुश सूचना के रूप में आते हैं जो फ़ोन लॉक होने पर भी बजते हैं। इस ब्राउज़र प्रोटोटाइप में पेज खुला रखें।',
'Session':'सेशन','Signed in on this device':'इस डिवाइस पर साइन इन','Access scope':'एक्सेस दायरा','Partner support':'पार्टनर सपोर्ट','Log out':'लॉग आउट','Stay logged in':'लॉग इन रहें','Log out anyway':'फिर भी लॉग आउट करें','remembered':'याद रखा गया','not remembered':'याद नहीं रखा गया',
'Timers keep running on the server after you log out. Cases you don\'t accept or dispatch in time will be reassigned.':'लॉग आउट के बाद भी टाइमर सर्वर पर चलते रहते हैं। समय पर स्वीकार या डिस्पैच न किए गए केस दूसरे को दे दिए जाएंगे।',
'System notifications enabled.':'सिस्टम सूचनाएं चालू हो गईं।','Notifications were not allowed. In-app alerts and sounds still work.':'सूचनाओं की अनुमति नहीं मिली। ऐप के अलर्ट और आवाज़ फिर भी काम करेंगे।','Notifications are blocked in this view. In-app alerts still work.':'इस व्यू में सूचनाएं ब्लॉक हैं। ऐप के अलर्ट फिर भी काम करेंगे।','This browser does not support system notifications.':'यह ब्राउज़र सिस्टम सूचनाएं सपोर्ट नहीं करता।',
/* services & statuses */
'Towing — breakdown':'टोइंग — ब्रेकडाउन','Towing — accident':'टोइंग — दुर्घटना','Flat tyre support':'पंक्चर टायर सहायता','Battery jump start':'बैटरी जंप स्टार्ट','Fuel delivery (up to 5 L)':'ईंधन डिलीवरी (5 लीटर तक)','Key loss — spare key':'चाबी खोना — अतिरिक्त चाबी',
'Towing':'टोइंग','Accident towing':'दुर्घटना टोइंग','Flat tyre':'पंक्चर टायर','Jump start':'जंप स्टार्ट','Fuel delivery':'ईंधन डिलीवरी','Key loss':'चाबी खोना',
'Towing (Mechanical / Electrical Failure)':'टोइंग (मैकेनिकल / इलेक्ट्रिकल खराबी)','Towing (Accident)':'टोइंग (दुर्घटना)','Flat tyre support':'पंक्चर टायर सहायता','Battery Jump Start':'बैटरी जंप स्टार्ट','Fuel Delivery (up to 5 Ltr) – Paid basis':'ईंधन डिलीवरी (5 लीटर तक) – सशुल्क','Key Loss Support – Arrangement of spare key':'चाबी खोने पर सहायता – अतिरिक्त चाबी की व्यवस्था',
'2 Wheeler':'2 पहिया','2 Wheeler EV':'2 पहिया EV','4 Wheeler':'4 पहिया','4 Wheeler EV':'4 पहिया EV','Petrol':'पेट्रोल','Diesel':'डीज़ल','Electric':'इलेक्ट्रिक','Roadside Assistance':'रोडसाइड असिस्टेंस',
/* VCRF form */
'This section isn\'t available right now':'यह भाग अभी उपलब्ध नहीं है','Back to case':'केस पर वापस','Pickup':'पिकअप','Drop':'ड्रॉप','On-spot':'मौके पर','Case & vehicle details':'केस और वाहन विवरण','Parts checklist · pickup':'पार्ट्स चेकलिस्ट · पिकअप','Parts checklist · drop':'पार्ट्स चेकलिस्ट · ड्रॉप','Parts checklist':'पार्ट्स चेकलिस्ट',
'Photos · incident & loading':'फ़ोटो · घटना स्थल और लोडिंग','Photos · incident location':'फ़ोटो · घटना स्थल','Photos · drop location':'फ़ोटो · ड्रॉप स्थान','Pickup verified by':'पिकअप सत्यापनकर्ता','Drop verified by':'ड्रॉप सत्यापनकर्ता','Terms & sign-off':'शर्तें और साइन-ऑफ़',
'SRN Number':'SRN नंबर','Case creation date':'केस बनने की तारीख','Customer details':'ग्राहक विवरण','Customer Name':'ग्राहक का नाम','Mobile Number':'मोबाइल नंबर','Incident Location':'घटना स्थल','Drop Location':'ड्रॉप स्थान','Vehicle details':'वाहन विवरण','Registration Number':'रजिस्ट्रेशन नंबर','Make':'कंपनी','Model':'मॉडल','Category':'श्रेणी',
'Engine Number *':'इंजन नंबर *','Chassis Number *':'चेसिस नंबर *','Engine Number':'इंजन नंबर','Chassis Number':'चेसिस नंबर','As on the engine / RC':'इंजन / RC के अनुसार','17-character VIN':'17 अक्षरों का VIN','Pre-filled from the policy where available. Check against the vehicle and correct if different.':'जहाँ उपलब्ध हो, पॉलिसी से पहले से भरा है। वाहन से मिलाएं और अलग हो तो सुधारें।',
'Vehicle parts & accessories checklist':'वाहन पार्ट्स और एक्सेसरीज़ चेकलिस्ट','Tick each part that is present at pickup. Leave unticked if missing.':'पिकअप पर मौजूद हर पार्ट पर टिक करें। न हो तो खाली छोड़ें।','Tick each part that is present at drop-off. Leave unticked if missing.':'ड्रॉप पर मौजूद हर पार्ट पर टिक करें। न हो तो खाली छोड़ें।',
'Component / Part':'कंपोनेंट / पार्ट','Tick all':'सभी पर टिक करें','Same as pickup':'पिकअप जैसा','Unticked parts are recorded as not present at pickup.':'बिना टिक वाले पार्ट पिकअप पर मौजूद नहीं माने जाएंगे।','Present':'मौजूद','Not present':'मौजूद नहीं','Filled at drop':'ड्रॉप पर भरा जाएगा',
'At incident location':'घटना स्थल पर','Vehicle loading':'वाहन लोडिंग','At drop location':'ड्रॉप स्थान पर','Tap to capture':'फ़ोटो लेने के लिए टैप करें','Demo: add sample photos':'डेमो: सैंपल फ़ोटो जोड़ें','at least 1 required':'कम से कम 1 ज़रूरी','time-stamped & geo-tagged':'समय और लोकेशन के साथ',
'Customer and technician confirm the parts checklist and photos at pickup.':'ग्राहक और तकनीशियन पिकअप पर पार्ट्स चेकलिस्ट और फ़ोटो की पुष्टि करते हैं।',"Customer and the receiving dealer / workshop confirm the vehicle's condition at drop-off.":'ग्राहक और प्राप्त करने वाले डीलर / वर्कशॉप ड्रॉप पर वाहन की स्थिति की पुष्टि करते हैं।',
'Customer Signature':'ग्राहक के हस्ताक्षर','Customer Signature *':'ग्राहक के हस्ताक्षर *','Technician Signature':'तकनीशियन के हस्ताक्षर','Dealer Signature':'डीलर के हस्ताक्षर','Dealer Signature *':'डीलर के हस्ताक्षर *','Signature':'हस्ताक्षर','Signature *':'हस्ताक्षर *','Sign inside the box':'बॉक्स के अंदर हस्ताक्षर करें','Signed ✓':'हस्ताक्षर हो गए ✓','Clear':'मिटाएं','Use signature captured earlier':'पहले लिए गए हस्ताक्षर इस्तेमाल करें',
'Terms, disclaimers & declarations':'शर्तें, अस्वीकरण और घोषणाएं','By signing this Vehicle Condition Report, the customer and the Across Assist technician confirm that they have read, understood and accepted the terms set out below.':'इस वाहन स्थिति रिपोर्ट पर हस्ताक्षर करके ग्राहक और Across Assist तकनीशियन पुष्टि करते हैं कि उन्होंने नीचे दी गई शर्तें पढ़, समझ और स्वीकार कर ली हैं।',
'The customer has read and accepted the terms above.':'ग्राहक ने ऊपर दी गई शर्तें पढ़ और स्वीकार कर ली हैं।','Customer sign-off':'ग्राहक साइन-ऑफ़','Technician sign-off':'तकनीशियन साइन-ऑफ़','Date & Time':'तारीख और समय','Recorded on submit':'सबमिट करने पर दर्ज होगा',
'Complete these to continue:':'आगे बढ़ने के लिए ये पूरे करें:','Customer acceptance of the terms':'ग्राहक द्वारा शर्तों की स्वीकृति','Customer sign-off signature':'ग्राहक साइन-ऑफ़ हस्ताक्षर','Technician sign-off signature':'तकनीशियन साइन-ऑफ़ हस्ताक्षर','Next':'आगे','Submit':'सबमिट करें','draft saved as you go':'ड्राफ़्ट अपने आप सेव होता है',
'VCRF generated and shared with the customer.':'VCRF बन गया और ग्राहक के साथ साझा हो गया।','Pickup section saved. Finish the other section any time.':'पिकअप भाग सेव हो गया। दूसरा भाग कभी भी पूरा करें।','Drop section saved. Finish the other section any time.':'ड्रॉप भाग सेव हो गया। दूसरा भाग कभी भी पूरा करें।',
'Generated':'बन गया','Pickup section saved · drop pending':'पिकअप भाग सेव · ड्रॉप बाकी','Shared with the customer by SMS / WhatsApp and synced to the Across Assist CRM.':'SMS / WhatsApp से ग्राहक को भेजा गया और Across Assist CRM में सिंक हुआ।','In progress':'प्रगति में',
/* parts */
'Headlight':'हेडलाइट','Headlights':'हेडलाइट्स','Tail Lamp':'टेल लैंप','Tail Lamps':'टेल लैंप','Indicators':'इंडिकेटर','Rear View Mirrors':'रियर व्यू मिरर','Seat':'सीट','Side Panels':'साइड पैनल','Fuel Tank Cap':'फ्यूल टैंक कैप','Battery':'बैटरी','Battery Pack':'बैटरी पैक','Portable Charger':'पोर्टेबल चार्जर','Tyres':'टायर','Rims / Hub Caps':'रिम / हब कैप','Registration Plate':'नंबर प्लेट','Registration Plates':'नंबर प्लेटें',
'Accessories (Helmet / Tool Kit / Documents)':'एक्सेसरीज़ (हेलमेट / टूल किट / दस्तावेज़)','Accessories (Tool Kit / Documents)':'एक्सेसरीज़ (टूल किट / दस्तावेज़)','Wipers':'वाइपर','Windshield & Glass':'विंडशील्ड और कांच','Bumpers':'बंपर','Spare Wheel, Jack & Tools':'स्टेपनी, जैक और औज़ार','Rims / Wheel Caps':'रिम / व्हील कैप','Charging Port Cover':'चार्जिंग पोर्ट कवर','Portable Charger / Charging Cable':'पोर्टेबल चार्जर / चार्जिंग केबल',
/* terms (shown to the customer in the app) */
'Forced Entry Authorisation':'जबरन प्रवेश की अनुमति','Data & Privacy Consent':'डेटा और गोपनीयता सहमति','Service Eligibility':'सेवा पात्रता','Towing & Recovery Authorisation':'टोइंग और रिकवरी की अनुमति','Vehicle Condition Acknowledgement':'वाहन स्थिति की स्वीकृति','Temporary / Spare Wheel Notice':'अस्थायी / स्टेपनी पहिया सूचना','Non-Standard Fitments':'गैर-मानक फिटमेंट','Valuables & Personal Items':'कीमती और निजी सामान','Service Satisfaction':'सेवा संतुष्टि',
"The customer confirms they are the vehicle's owner or an authorised driver, and has asked the Across Assist team to open the vehicle by force where no key is available. The customer accepts responsibility for any minor damage to locks or trim that results solely from this process.":'ग्राहक पुष्टि करते हैं कि वे वाहन के मालिक या अधिकृत चालक हैं, और चाबी उपलब्ध न होने पर उन्होंने Across Assist टीम से वाहन को जबरन खोलने का अनुरोध किया है। इस प्रक्रिया से ताले या ट्रिम को होने वाले किसी भी मामूली नुकसान की ज़िम्मेदारी ग्राहक की होगी।',
"The customer agrees that their personal and vehicle details may be shared with Across Assist's service partners, towing operators and insurance providers solely to deliver this assistance, handled under Across Assist's privacy policy at acrossassist.com/privacy.":'ग्राहक सहमत हैं कि उनकी निजी और वाहन की जानकारी केवल यह सहायता देने के लिए Across Assist के सर्विस पार्टनर, टोइंग ऑपरेटर और बीमा कंपनियों के साथ साझा की जा सकती है, जिसे acrossassist.com/privacy पर दी गई Across Assist की गोपनीयता नीति के तहत संभाला जाएगा।',
'The customer confirms that, to the best of their knowledge, they are eligible for this assistance service. If it is later found that they were not eligible, they agree to bear the cost of the assistance provided.':'ग्राहक पुष्टि करते हैं कि उनकी जानकारी के अनुसार वे इस सहायता सेवा के पात्र हैं। बाद में अपात्र पाए जाने पर वे दी गई सहायता का खर्च उठाने के लिए सहमत हैं।',
'The customer authorises Across Assist and its service partner to load, secure and tow the vehicle using the method explained, and accepts that ordinary handling risks apply during loading, transit and unloading.':'ग्राहक Across Assist और उसके सर्विस पार्टनर को बताए गए तरीके से वाहन को लोड, सुरक्षित और टो करने की अनुमति देते हैं, और स्वीकार करते हैं कि लोडिंग, परिवहन और अनलोडिंग के दौरान सामान्य जोखिम रहते हैं।',
'The customer confirms that any existing damage has been pointed out and recorded on the Vehicle Damage Mapping page before pickup, and understands this is a visual check at pickup rather than a full workshop inspection.':'ग्राहक पुष्टि करते हैं कि पिकअप से पहले मौजूदा नुकसान बताया और वाहन डैमेज मैपिंग पेज पर दर्ज किया गया है, और समझते हैं कि यह पिकअप पर दृश्य जाँच है, पूरी वर्कशॉप जाँच नहीं।',
'Where a space-saver or temporary wheel is fitted, the customer understands it is for short-distance use only and must be replaced with a permanent wheel at the earliest opportunity; related dashboard warnings do not indicate a new fault.':'जहाँ स्पेस-सेवर या अस्थायी पहिया लगाया गया है, ग्राहक समझते हैं कि यह केवल कम दूरी के लिए है और जल्द से जल्द स्थायी पहिये से बदला जाना चाहिए; इससे जुड़ी डैशबोर्ड चेतावनियाँ किसी नई खराबी का संकेत नहीं हैं।',
'Where non-standard parts, wheels or accessories are fitted, the customer has asked the team to remove them where necessary to safely load or transport the vehicle, and accepts responsibility for any resulting damage.':'जहाँ गैर-मानक पार्ट्स, पहिये या एक्सेसरीज़ लगे हैं, ग्राहक ने वाहन को सुरक्षित लोड या ले जाने के लिए ज़रूरत पड़ने पर उन्हें हटाने को कहा है, और इससे होने वाले नुकसान की ज़िम्मेदारी स्वीकार करते हैं।',
'The customer confirms they have removed all personal belongings and valuables from the vehicle before handover. Across Assist is not responsible for items left inside the vehicle during pickup, transit or drop-off.':'ग्राहक पुष्टि करते हैं कि उन्होंने सौंपने से पहले वाहन से सारा निजी और कीमती सामान निकाल लिया है। पिकअप, परिवहन या ड्रॉप के दौरान वाहन में छूटे सामान के लिए Across Assist ज़िम्मेदार नहीं है।',
'The customer confirms they are satisfied with the service provided by Across Assist at the time of this handover. Feedback can be shared at support@acrossassist.com.':'ग्राहक पुष्टि करते हैं कि वे इस हैंडओवर के समय Across Assist द्वारा दी गई सेवा से संतुष्ट हैं। प्रतिक्रिया support@acrossassist.com पर भेजी जा सकती है।',
/* misc */
'Map: incident location':'मैप: घटना स्थल','Map: incident location and drop location':'मैप: घटना स्थल और ड्रॉप स्थान','Map: your vehicle, incident location':'मैप: आपका वाहन, घटना स्थल','Map: your vehicle, incident location and drop location':'मैप: आपका वाहन, घटना स्थल और ड्रॉप स्थान','Vehicle damage map':'वाहन डैमेज मैप',
'No case is awaiting acceptance. Assign one first.':'कोई केस स्वीकृति के लिए लंबित नहीं है। पहले एक आवंटित करें।','No accepted case is awaiting dispatch.':'कोई स्वीकृत केस डिस्पैच के लिए लंबित नहीं है।','No vehicle is on the move right now.':'अभी कोई वाहन चल नहीं रहा।',
'Accepted in':'स्वीकार में','Dispatched in':'डिस्पैच में','Respond':'जवाब दें','Open':'खोलें','Main':'मुख्य',
'Only 1 minute remaining to dispatch the vehicle. Failure to dispatch within the stipulated time will result in the case being reassigned to another service partner.':'वाहन भेजने के लिए केवल 1 मिनट बचा है। तय समय में वाहन न भेजने पर केस किसी अन्य सर्विस पार्टनर को दे दिया जाएगा।',
'customer notified':'ग्राहक को सूचना भेजी गई','Sector 42':'सेक्टर 42',
/* voice offer */
'Calling about a new case…':'एक नए केस के बारे में कॉल…','Decline':'अस्वीकार','Answer':'उठाएं','Decline just stops the ringing — the offer stays open on screen.':'अस्वीकार करने से सिर्फ घंटी बंद होगी — ऑफ़र स्क्रीन पर खुला रहेगा।','Mute':'म्यूट','Unmute':'अनम्यूट','End':'समाप्त','Back to the case':'केस पर वापस','Accepted ✓ — dispatch in the app':'स्वीकार ✓ — ऐप में वाहन भेजें','Offer closed':'ऑफ़र बंद','Answer by voice':'आवाज़ से जवाब दें','Talk to our assistant — say yes or no and your ETA, hands-free.':'हमारे असिस्टेंट से बात करें — हाँ या ना और पहुँचने का समय बताएं, बिना हाथ लगाए।','Connecting…':'कनेक्ट हो रहा है…','Listening':'सुन रहे हैं','Assistant speaking':'असिस्टेंट बोल रहा है',
};
const HI_DUR = s=>s; /* durations are formatted natively below */
/* patterns for text that carries live values; $n placeholders are translated recursively when wrapped in {} */
const HI_PAT = [
  [/^(\d+) active$/, m=>`${m[1]} सक्रिय`],
  [/^(\d+) of (\d+) ticked as present$/, m=>`${m[2]} में से ${m[1]} मौजूद`],
  [/^(\d+) cases? received$/, m=>`${m[1]} केस प्राप्त`],
  [/^([\d.]+) km$/, m=>`${m[1]} कि.मी.`],
  [/^(\d+) min$/, m=>`${m[1]} मिनट`],
  [/^([\d.]+) km · ~(\d+) min away$/, m=>`${m[1]} कि.मी. · ~${m[2]} मिनट दूर`],
  [/^~?(\d+) min away$/, m=>`~${m[1]} मिनट दूर`],
  [/^([\d.]+) km away\. Accept within 5 minutes\.$/, m=>`${m[1]} कि.मी. दूर। 5 मिनट में स्वीकार करें।`],
  [/^([\d.]+) km away$/, m=>`${m[1]} कि.मी. दूर`],
  [/^([\d.]+) km to incident$/, m=>`घटना स्थल ${m[1]} कि.मी.`],
  [/^([\d.]+) km to drop$/, m=>`ड्रॉप ${m[1]} कि.मी.`],
  [/^Drop \+([\d.]+) km$/, m=>`ड्रॉप +${m[1]} कि.मी.`],
  [/^Accepted in (.+)$/, m=>`स्वीकार में ${m[1]}`],
  [/^Dispatched in (.+)$/, m=>`डिस्पैच में ${m[1]}`],
  [/^Accepted (\d.*)$/, m=>`स्वीकृत ${m[1]}`],
  [/^completed (.+)$/, m=>`पूरा ${m[1]}`],
  [/^Call (.+)$/, m=>`${m[1]} को कॉल करें`],
  [/^Notifications, (\d+) unread$/, m=>`सूचनाएं, ${m[1]} अपठित`],
  [/^Landmark: (.+)$/, m=>`लैंडमार्क: ${m[1]}`],
  [/^Remove photo (\d+)$/, m=>`फ़ोटो ${m[1]} हटाएं`],
  [/^Photo (\d+)( \*)?$/, m=>`फ़ोटो ${m[1]}${m[2]||''}`],
  [/^(.+) present at (pickup|drop)$/, m=>`${tr(m[1])} ${m[2]==='pickup'?'पिकअप':'ड्रॉप'} पर मौजूद`],
  [/^Swipe to update status: (.+)$/, m=>`स्टेटस अपडेट के लिए स्वाइप करें: ${tr(m[1])}`],
  [/^(Customer |Technician |Dealer )?Signature — (.+?)( \*| pad)?$/, m=>`${m[1]?tr(m[1].trim()+' Signature'):'हस्ताक्षर'} — ${m[2]}${m[3]===' *'?' *':''}`],
  [/^(.+) pad$/, m=>`${tr(m[1].replace(/ \*$/,''))} पैड`],
  [/^Only cases assigned to (.+)$/, m=>`केवल ${m[1]} को आवंटित केस`],
  [/^You see only cases assigned to (.+)$/, m=>`आप केवल ${m[1]} को आवंटित केस देखते हैं`],
  [/^Since (.+)$/, m=>`${m[1]} से`],
  [/^valid until (.+)$/, m=>`${m[1]} तक मान्य`],
  [/^Partner since (\w{3}) (\d{4})$/, m=>`${MONTHS_HI[m[1]]||m[1]} ${m[2]} से पार्टनर`],
  [/^Welcome, (.+) team$/, m=>`स्वागत है, ${m[1]} टीम`],
  [/^Vendor ID or password is incorrect\. (\d+) attempts? left before your account is locked\.$/, m=>`वेंडर ID या पासवर्ड गलत है। खाता लॉक होने से पहले ${m[1]} प्रयास बचे हैं।`],
  [/^Too many failed attempts\. This account is locked for (\d+) more minutes\. (.*)$/, m=>`बहुत अधिक गलत प्रयास। यह खाता ${m[1]} मिनट और लॉक रहेगा। पासवर्ड रीसेट करें या पार्टनर सपोर्ट 0120-4501405 पर कॉल करें।`],
  [/^(.+) \((VND-\d+)\) is not active on the partner network\. .*$/, m=>`${m[1]} (${m[2]}) पार्टनर नेटवर्क पर सक्रिय नहीं है। दोबारा सक्रिय करने के लिए अपने Across Assist पार्टनर मैनेजर से संपर्क करें।`],
  [/^Reset link sent by SMS to the registered mobile ending (\d+)\.$/, m=>`रीसेट लिंक ${m[1]} पर खत्म होने वाले पंजीकृत मोबाइल पर SMS से भेजा गया।`],
  [/^(SRN\d+) was not accepted within 5 minutes and has been reassigned to another partner\.$/, m=>`${m[1]} 5 मिनट में स्वीकार नहीं हुआ और दूसरे पार्टनर को दे दिया गया।`],
  [/^No vehicle was dispatched for (SRN\d+) within 10 minutes of acceptance, so the case has been reassigned\. This counts against your SLA score\.$/, m=>`${m[1]} के लिए स्वीकार करने के 10 मिनट में वाहन नहीं भेजा गया, इसलिए केस दूसरे को दे दिया गया। इससे आपका SLA स्कोर घटेगा।`],
  [/^(SRN\d+) closed\. VCRF shared with the customer\.$/, m=>`${m[1]} बंद हुआ। VCRF ग्राहक के साथ साझा हुआ।`],
  [/^(SRN\d+) closed\. VCRF is pending — please complete it\.$/, m=>`${m[1]} बंद हुआ। VCRF बाकी है — कृपया पूरा करें।`],
  [/^You have (\d+) active cases?$/, m=>`आपके ${m[1]} सक्रिय केस हैं`],
  [/^You rejected this case(?: \((.+)\))?\. It was reassigned to another partner\.$/, m=>`आपने यह केस अस्वीकार किया${m[1]?` (${tr(m[1])})`:''}। इसे दूसरे पार्टनर को दे दिया गया।`],
  [/^You released this case \((.+)\)\. It was reassigned\.$/, m=>`आपने यह केस छोड़ा (${tr(m[1])})। इसे दूसरे को दे दिया गया।`],
  [/^You seem to be ([\d.]+) km away$/, m=>`आप लगभग ${m[1]} कि.मी. दूर लगते हैं`],
  [/^GPS shows the vehicle hasn't reached the (incident|drop) location yet\..*$/, m=>`GPS के अनुसार वाहन अभी ${m[1]==='incident'?'घटना स्थल':'ड्रॉप स्थान'} पर नहीं पहुँचा है। केवल तभी मार्क करें जब ड्राइवर सच में वहाँ हो — यह अपडेट Across Assist को समीक्षा के लिए भेजा जाएगा।`],
  [/^Next: (.+)$/, m=>`अगला: ${tr(m[1])}`],
  [/^Step (\d+) of (\d+)$/, m=>`चरण ${m[1]}/${m[2]}`],
  [/^Up to (\d+) photos$/, m=>`अधिकतम ${m[1]} फ़ोटो`],
  [/^At least one photo: (.+)$/, m=>`कम से कम एक फ़ोटो: ${tr(m[1])}`],
  [/^Some parts differ from pickup: (.+)\. Across Assist will review this\.$/, m=>`कुछ पार्ट्स पिकअप से अलग हैं: ${m[1].split(', ').map(tr).join(', ')}। Across Assist इसकी समीक्षा करेगा।`],
  [/^New case · accept within$/, ()=>'नया केस · स्वीकार करें'],
];
function trDur(s){ return s; }
/* translate one string: exact → split on separators (longest known phrase first) → patterns */
function trOne(s){
  if(Object.prototype.hasOwnProperty.call(HI,s)) return HI[s];
  for(const [re,fn] of HI_PAT){ if(!fn) continue; const m=s.match(re); if(m) return fn(m); }
  return null;
}
function tr(s){
  if(LANG!=='hi'||!s) return s;
  if(Object.prototype.hasOwnProperty.call(HI,s)) return HI[s];
  for(const sep of [' • ',' · ']){
    if(!s.includes(sep)) continue;
    const seg=s.split(sep), out=[]; let changed=false;
    for(let i=0;i<seg.length;){
      let done=false;
      for(let j=seg.length;j>i;j--){ const cand=seg.slice(i,j).join(sep); const x=(j-i>1)?(Object.prototype.hasOwnProperty.call(HI,cand)?HI[cand]:null):tr(cand);
        if(x!=null&&(x!==cand||j-i===1)){ out.push(x); if(x!==cand) changed=true; i=j; done=true; break; } }
      if(!done){ out.push(seg[i]); i++; }
    }
    if(changed) return out.join(sep);
  }
  const x=trOne(s); return x==null?s:x;
}
const MONTHS_HI={Jan:'जनवरी',Feb:'फ़रवरी',Mar:'मार्च',Apr:'अप्रैल',May:'मई',Jun:'जून',Jul:'जुलाई',Aug:'अगस्त',Sep:'सितंबर',Oct:'अक्टूबर',Nov:'नवंबर',Dec:'दिसंबर'};
const SKIP_SEL='.a4-stack,script,style,.mono,.plate,code';
function i18nNode(node){
  if(LANG!=='hi'||!node) return;
  if(node.nodeType===3){ const p=node.parentElement; if(!p||p.closest(SKIP_SEL)) return; const raw=node.nodeValue, t=raw.trim(); if(!t||!/[A-Za-z]/.test(t)) return; const x=tr(t); if(x!==t) node.nodeValue=raw.replace(t,x); return; }
  if(node.nodeType!==1||node.closest(SKIP_SEL)) return;
  for(const a of ['placeholder','aria-label','title']){ if(node.hasAttribute&&node.hasAttribute(a)){ const v=node.getAttribute(a), x=tr(v.trim()); if(x!==v.trim()) node.setAttribute(a,x); } }
  node.querySelectorAll&&node.querySelectorAll('[placeholder],[aria-label],[title]').forEach(e=>{ if(e.closest(SKIP_SEL)) return; for(const a of ['placeholder','aria-label','title']){ if(e.hasAttribute(a)){ const v=e.getAttribute(a), x=tr(v.trim()); if(x!==v.trim()) e.setAttribute(a,x); } } });
  const w=document.createTreeWalker(node,NodeFilter.SHOW_TEXT); let n; const list=[]; while(n=w.nextNode()) list.push(n); list.forEach(i18nNode);
}
let I18N_OBS=null;
function i18nWatch(){
  const dev=document.getElementById('device'); if(!dev||I18N_OBS) return;
  I18N_OBS=new MutationObserver(ms=>{ if(LANG!=='hi') return; for(const m of ms){ if(m.type==='characterData') i18nNode(m.target); else m.addedNodes.forEach(i18nNode); } });
  I18N_OBS.observe(dev,{childList:true,subtree:true,characterData:true});
}


/* ---- SLA windows are now configurable (30 s / 1 min by default) and there is a movement watchdog ---- */
const hiWin = (x) => String(x).replace(/(\d+) min (\d+) s/, '$1 मिनट $2 सेकंड').replace(/(\d+) seconds?/, '$1 सेकंड').replace(/(\d+) minutes?/, '$1 मिनट');
Object.assign(HI, {
  'Not accepted in time — reassigned': 'समय पर स्वीकार नहीं किया — दूसरे पार्टनर को दिया गया',
  'Vehicle not dispatched in time — reassigned': 'समय पर वाहन नहीं भेजा — दूसरे पार्टनर को दिया गया',
  'Vehicle did not start moving after dispatch — reassigned': 'डिस्पैच के बाद वाहन नहीं चला — दूसरे पार्टनर को दिया गया',
  'Vehicle not moving': 'वाहन नहीं चल रहा',
  'Start driving now or the case will be reassigned': 'अभी गाड़ी चलाएं, वरना केस दूसरे पार्टनर को दे दिया जाएगा',
  'Vehicle is moving — the customer can see you on the way.': 'वाहन चल रहा है — ग्राहक आपको रास्ते में देख सकता है।',
  'The vehicle did not start moving after dispatch, so the case has been reassigned to another partner. Only dispatch when the vehicle is ready to leave.': 'डिस्पैच के बाद वाहन नहीं चला, इसलिए केस किसी अन्य पार्टनर को दे दिया गया। वाहन निकलने के लिए तैयार होने पर ही डिस्पैच करें।',
  'Case reassigned — vehicle not moving': 'केस दूसरे पार्टनर को दिया गया — वाहन नहीं चला',
});
HI_PAT.push(
  [/^Only (\d+) seconds left!$/, (m) => `केवल ${m[1]} सेकंड बचे!`],
  [/^Only (\d+) seconds remaining! Please accept or reject this case immediately\.$/, (m) => `केवल ${m[1]} सेकंड बचे हैं! कृपया इस केस को तुरंत स्वीकार या अस्वीकार करें।`],
  [/^URGENT: (\d+) seconds left to dispatch$/, (m) => `अत्यावश्यक: डिस्पैच के लिए ${m[1]} सेकंड बचे`],
  [/^(?:URGENT: )?Only (\d+) seconds remaining to dispatch the vehicle\. (.+)$/, (m) => `अत्यावश्यक: वाहन भेजने के लिए केवल ${m[1]} सेकंड बचे हैं। तय समय में वाहन न भेजने पर केस किसी अन्य सर्विस पार्टनर को दे दिया जाएगा।`],
  [/^Case accepted\. Dispatch a vehicle within (.+)\.$/, (m) => `केस स्वीकार किया गया। ${hiWin(m[1])} में वाहन भेजें।`],
  [/^Strict SLA: if no vehicle is dispatched in (.+), the case is automatically reassigned to another partner\.$/, (m) => `सख्त SLA: ${hiWin(m[1])} में वाहन न भेजने पर केस अपने आप किसी अन्य पार्टनर को दे दिया जाता है।`],
  [/^Keep the app open\. You'll hear a chime and get (.+) to accept when a case is assigned\.$/, (m) => `ऐप खुला रखें। केस आने पर आपको घंटी सुनाई देगी और स्वीकार करने के लिए ${hiWin(m[1])} मिलेंगे।`],
  [/^You did not accept or reject the case within (.+?), so (.+)$/, (m) => `आपने ${hiWin(m[1])} में केस स्वीकार या अस्वीकार नहीं किया, इसलिए बॉट ने इसे किसी अन्य पार्टनर को दे दिया। अब आप इसे स्वीकार नहीं कर सकते।`],
  [/^No vehicle was dispatched within (.+?) of accepting, (.+)$/, (m) => `स्वीकार करने के ${hiWin(m[1])} के भीतर कोई वाहन नहीं भेजा गया, इसलिए केस किसी अन्य पार्टनर को दे दिया गया।`],
  [/^Vehicle not moving! Start driving now — this case will be reassigned in (\d+:\d+)\.$/, (m) => `वाहन नहीं चल रहा! अभी गाड़ी चलाएं — ${m[1]} में यह केस दूसरे पार्टनर को दे दिया जाएगा।`],
  [/^Waiting for the vehicle to start moving\. If it doesn't move within (\d+:\d+), the case is reassigned\.$/, (m) => `वाहन के चलने का इंतज़ार। ${m[1]} में न चलने पर केस दूसरे पार्टनर को दे दिया जाएगा।`],
  [/^(.+) km away\. Accept within (.+)\.$/, (m) => `${m[1]} कि.मी. दूर। ${hiWin(m[2])} में स्वीकार करें।`],
  [/^Target: under (.+)$/, (m) => `लक्ष्य: ${hiWin(m[1])} से कम`],
  [/^(SRN\d+): start driving now — the case will be reassigned in (.+)\.$/, (m) => `${m[1]}: अभी गाड़ी चलाएं — ${hiWin(m[2])} में केस दूसरे पार्टनर को दे दिया जाएगा।`],
);

export function setLangValue(l) {
  LANG = l;
  try { localStorage.setItem("aa_vendor_lang", l); } catch (e) {}
  document.documentElement.lang = l === "hi" ? "hi" : "en";
  const dev = document.getElementById("device"); if (dev) { dev.classList.toggle("lang-hi", l === "hi"); if (l === "hi") i18nNode(dev); }
}
export { tr, i18nNode, i18nWatch };
