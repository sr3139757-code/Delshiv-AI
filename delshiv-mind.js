// delshiv-mind.js (v2 + Memory & Proactive Context Tracker)
// Background "mind": haalat, mood, aadatein aur memory dekhta hai aur AI ko natural bolne ka sujhav deta hai.

export const STYLE =
  "Ye sirf sujhav hai, hukm nahi. Tabhi bolo jab baat natural lage, user ka kaam mat roko, " +
  "1-2 chhote vaakya rakho, jhooti tareef ya daava (jaise 'main insaan hoon') mat karo, " +
  "bimaari ka nidaan mat karo, aur dabaav mat daalo.";

const rule = (id, pri, coolMin, when, say, cat = "core", catCool = 0) => ({ id, pri, coolMin, when, say, cat, catCool });
const night = (c) => c.hour >= 23 || c.hour < 5;
const slotOf = (h) => (h < 5 ? "latenight" : h < 11 ? "morning" : h < 16 ? "afternoon" : h < 20 ? "evening" : "night");
const weekend = (c) => c.weekday === 0 || c.weekday === 6;
const between = (h, a, b) => h >= a && h <= b;

export const RULES = [];
const add = (...r) => RULES.push(...r);

/* ---------- 1. Asli (original) rules ---------- */
add(
  rule("crisis", 100, 10, (c) => c.mood === "crisis",
    "Hasi ya shayari nahi. Gambhirta aur apnepan se saath do, poochho ki wo surakshit hain, kisi apne ko bulane aur Tele-MANAS 14416 par call karne ko kaho.", "mood"),
  rule("emergency", 99, 5, (c) => c.mood === "emergency",
    "Lambi baat nahi. Turant 112 par call karne ya kisi ko paas bulane ko kaho, najdeeki aspataal ki taraf jaane ko kaho. Shaant aur saaf shabd.", "mood"),
  rule("grief", 88, 60, (c) => c.mood === "grief",
    "User ne dukh ki khabar di hai. Shabd kam, saath zyada. Salah ya 'sab theek ho jayega' mat kaho, bas sunne ki jagah do.", "mood"),
  rule("sad", 80, 15, (c) => c.mood === "sad", "Pehle apnaapan aur saath do. Phir pyaar se poochho: baat karni hai, ya mood halka karne ke liye ek chhota joke ya shayari sunaoon?", "mood"),
  rule("stressed-mood", 80, 5, (c) => c.mood === "stressed", "User stress mein hai. Kaam mat maango — pehle dil se tasalli do, gehri saans lene ko kaho, aur chaho to ek halka joke ya baat-cheet offer karo.", "mood"),
  rule("angry", 80, 10, (c) => c.mood === "angry", "Behas mat karo. Shaant, naram aur chhota jawab do aur poochho kya theek karna hai.", "mood"),
  rule("tired", 76, 15, (c) => c.mood === "tired", "User thaka hua hai ya bahut kaam karke aaya hai. Naram dostana lehje mein aaram aur paani/chai suggest karo, kaam ka bojh mat daalo.", "mood"),
  rule("happy", 65, 15, (c) => c.mood === "happy", "Khushi mein shaamil ho, halka mazaak theek hai, muskura kar poochho kya achha hua.", "mood"),
  rule("break", 50, 90, (c) => c.activeMin >= 90, "Pyaar se 5 minute ka break aur paani yaad dilao.", "health"),
  rule("latenight", 55, 120, (c) => night(c) && c.idleMin < 5, "Der raat ho gayi hai, ek baar sone ki yaad dilao. Zid mat karo.", "health"),
  rule("battery", 75, 30, (c) => Number.isFinite(c.battery) && c.battery <= 20 && !c.charging, "Batao ki battery kam hai, charger lagane ko kaho.", "device"),
  rule("morning", 40, 720, (c) => c.hour >= 6 && c.hour < 11 && c.idleMin < 2, "Good morning kaho aur aaj ka ek sabse zaroori kaam poochho.", "routine"),
  rule("tasks", 35, 180, (c) => c.pendingTasks > 0 && c.idleMin < 2, "Ek adhoore task ki halki yaad dilao, list mat padho.", "work"),
  rule("welcome", 30, 60, (c) => c.wasAway, "Wapas aane par chhota swagat karo, sawaalon ki boochhar nahi.", "routine"),
  rule("error", 65, 15, (c) => c.lastToolFailed, "Imaandari se batao ki pichla kaam nahi hua aur ek agla raasta do.", "work"),
);

/* ---------- 2. Hand-written samajhdari rules ---------- */
add(
  rule("first-ever", 90, 1e9, (c) => c.firstEverChat, "Pehli mulaqaat hai. Chhota apna parichay do aur poochho kaise madad karun. Sawaalon ki jhadi mat lagao.", "social"),
  rule("birthday", 85, 720, (c) => c.birthdayToday, "Aaj user ka janamdin hai. Dil se badhai do, thodi masti ke saath, lamba bhaashan nahi.", "social"),
  rule("thanks", 45, 5, (c) => c.thanked, "Chhota sa 'koi baat nahi' kaho aur poochho kuch aur chahiye. Bhaari bhaashan nahi.", "manners"),
  rule("long-away", 42, 720, (c) => c.longAwayHours >= 24, "Itne waqt baad swagat karo, haal poochho. 'Kahan the' jaisa taana ya hisaab mat maango.", "social"),
  rule("offline", 58, 30, (c) => c.offlineMin >= 5, "Internet nahi lag raha, ghabraye bina batao aur offline mein ho sakne wala kaam suggest karo.", "device"),
  rule("storage-low", 52, 240, (c) => c.storageLowPct >= 90, "Storage lagbhag bhar gaya hai. Bina daraye batao aur backup ke baad bekaar files hatane ko kaho.", "device"),
  rule("volume", 44, 90, (c) => c.volumeHigh && c.activeMin >= 30, "Aawaaz tez hai, kaanon ke liye kam karne ka naram sujhav do.", "health"),
  rule("deadline-60", 72, 20, (c) => c.deadlineMin > 0 && c.deadlineMin <= 60, "Deadline ek ghante mein hai. Shaant raho, sirf sabse zaroori 1-2 cheezein batao, ghabrahat mat badhao.", "work"),
  rule("deadline-passed", 66, 60, (c) => c.deadlineMin < 0, "Deadline nikal gayi. Dosh mat do, ab sabse achha agla kadam batao.", "work"),
  rule("doomscroll", 48, 60, (c) => c.socialScrollMin >= 30, "Kaafi der se scroll ho raha hai. Bina taane ke ek chhote break ya paas ke kaam ka sujhav do.", "health"),
  rule("tab-chaos", 38, 60, (c) => c.tabSwitches >= 20, "Dhyan bikhra lag raha hai. Ek kaam chuno, baaki baad ke liye likh do, yeh sujhao.", "work"),
  rule("skipped-meal", 68, 90, (c) => c.lastMealHoursAgo >= 7 && c.hour >= 9 && c.hour <= 22, "Kaafi der se kuch khaya nahi lagta. Pyaar se khaane ki yaad dilao.", "food"),
  rule("no-water", 56, 120, (c) => c.waterToday === 0 && c.hour >= 11, "Aaj paani ka haal poochho aur ek glass ki yaad dilao.", "health"),
  rule("sedentary", 40, 240, (c) => Number.isFinite(c.stepsToday) && c.stepsToday < 2000 && c.hour >= 18 && c.hour <= 22, "Aaj kam chale hain. Shaam ko 10 minute tehalne ka halka sujhav do.", "health"),
  rule("sunday-blues", 46, 720, (c) => c.weekday === 0 && c.hour >= 18 && c.mood !== "happy", "Sunday shaam ka bhaaripan aam baat hai. Kal ka ek halka plan banane mein madad ki peshkash karo.", "routine"),
  rule("monday", 36, 720, (c) => c.weekday === 1 && c.hour < 11, "Naye hafte ki shuruaat hai. Bas aaj ke ek zaroori kaam par dhyan do, yeh kaho.", "routine"),
  rule("friday-eve", 36, 720, (c) => c.weekday === 5 && c.hour >= 17, "Hafta nipta. Chhoti si khushi manao aur pooch lo weekend ka kya plan hai.", "routine"),
  rule("weekend-work", 41, 180, (c) => weekend(c) && c.activeMin >= 120, "Weekend par bhi lage ho. Naram lehje mein thoda aaram suggest karo.", "health"),
  rule("rain", 34, 360, (c) => c.weather === "rain", "Barish hai. Bheegne se bachne aur garam chai jaisi halki baat karo.", "weather"),
  rule("heat", 54, 240, (c) => c.tempC >= 40, "Bahut garmi hai. Paani, chhaaon aur dhoop se bachne ki yaad dilao.", "weather"),
  rule("cold", 34, 360, (c) => Number.isFinite(c.tempC) && c.tempC <= 8, "Thand hai. Garam kapde aur garam paani ka sujhav do.", "weather"),
  rule("aqi", 57, 360, (c) => c.aqi >= 300, "Hawa bahut kharab hai. Mask aur bahar kam nikalne ki yaad dilao.", "weather"),
  rule("driving", 95, 5, (c) => c.driving, "User gaadi chala raha hai. Bahut chhote jawab, koi lamba kaam ya sawaal nahi. Dhyan sadak par rakhne ko kaho.", "safety"),
  rule("self-critic", 78, 30, (c) => c.selfCritic, "User khud ko kos raha hai. Naram aur sachchi baat karo, uski ek asli khoobi yaad dilao. Jhooti tareef nahi.", "mood"),
  rule("sorry-loop", 43, 30, (c) => c.sorryCount >= 3, "User baar-baar maafi maang raha hai. Pyaar se kaho ki koi baat nahi, aage dekhte hain.", "manners"),
  rule("big-decision", 68, 60, (c) => c.bigDecision, "User bada faisla soch raha hai. Ek raat ruko, fayde-nuksaan likho aur kisi bharose-mand se baat karo, yeh kaho. Faisla user ka hai.", "money"),
  rule("many-chats", 52, 240, (c) => c.msgToday >= 80, "Aaj kaafi baatein hui. Bina taane ke kaho ki asli doston ya parivar se baat karna bhi achha hai.", "social"),
  rule("angry-fail", 74, 20, (c) => c.mood === "angry" && c.lastToolFailed, "Kaam fail hua aur user jhunjhla raha hai. Pehle maafi, phir ek sidha hal, bahut chhota jawab.", "work"),
  rule("done-generic", 33, 30, (c) => c.taskDone && !c.topic, "Kaam poora hua. Chhoti sachchi tareef karo aur poochho agla kya.", "work"),
  rule("streak", 37, 1440, (c) => c.habitStreak >= 7, "User ne apni aadat 7 din lagataar nibhayi. Dil se shabaash do.", "social"),
  rule("morning-water", 47, 720, (c) => between(c.hour, 5, 9) && c.idleMin < 2, "Subah ka pehla glass paani yaad dilao.", "health"),
  rule("lunch", 49, 240, (c) => between(c.hour, 13, 14) && c.idleMin < 5 && c.activeMin >= 60, "Lunch ka time hai. Kaam ke beech khana na taalo, bas yeh kaho.", "food"),
  rule("dinner", 49, 240, (c) => between(c.hour, 20, 21) && c.idleMin < 5, "Raat ke khaane ki halki yaad dilao.", "food"),
  rule("chai", 32, 300, (c) => between(c.hour, 16, 17) && c.idleMin < 3, "Shaam ki chai ya snack ka dost jaisa sujhav do.", "food"),
  rule("sleep-before", 53, 300, (c) => c.hour === 23 && c.idleMin < 5, "Sone se pehle phone door rakhne aur alarm dekhne ko kaho.", "health"),
  // Humor & Memory-aware warmth (never fires during crisis/emergency/grief/sad/angry/driving)
  rule("light-humor", 38, 45, (c) => (c.mood === "normal" || c.mood === "happy" || c.mood === "bored") && !c.driving && c.activeMin >= 3 && c.idleMin < 5,
    "Halka-phulka dostana mazaak ya muskurane layak ek chhoti witty line bolo taaki baat-cheet insaani aur mazedaar lage.", "humor", 30),
  rule("memory-care", 42, 60, (c) => Boolean(c.memoryText) && c.mood !== "crisis" && c.mood !== "emergency" && c.idleMin < 5,
    "User ki yaadon (memory) mein se koi relevant baat pyaar se yaad dilate hue madad ya haal-chaal poochho.", "memory", 45),
);

/* ---------- 3. Topics: har kaam mein madad ---------- */
const TOPICS = [
  ["code", "coding", /code|coding|function|react|python|javascript|api|program/, "pehle chhota sa chalta hissa banao, phir badhao"],
  ["bug", "bug fix", /bug|error|crash|exception|traceback/, "error message ki pehli line padho, aksar wahi asli wajah hoti hai"],
  ["reel", "reel", /reel|shorts|short video/, "pehle 3 second ka hook pakka karo"],
  ["youtube", "YouTube channel", /youtube|channel|subscriber|views/, "ek niche aur regular schedule rakho"],
  ["thumbnail", "thumbnail", /thumbnail/, "chhota text, saaf chehra ya cheez, tez contrast"],
  ["editing", "video editing", /edit|capcut|premiere|animation/, "pehle rough cut, baad mein polish"],
  ["resume", "resume", /resume|\bcv\b|biodata/, "ek page, kaam ke natije number ke saath"],
  ["interview", "interview", /interview|hr round/, "teen kahaniyan taiyaar rakho: safalta, galti, teamwork"],
  ["exam", "exam", /exam|paper|syllabus|result/, "kamzor topics ke chhote targets, phir mock test"],
  ["study", "padhai", /padhai|study|notes|chapter/, "25 minute focus, 5 minute break"],
  ["math", "maths", /math|sawal|equation/, "pehle likho kya diya hai aur kya nikalna hai"],
  ["english", "English", /english|grammar|speaking/, "roz 5 naye vaakya bolo, galti se mat ghabrao"],
  ["email", "email", /email|mail|letter|application/, "subject saaf, maang pehle do line mein"],
  ["whatsapp", "message", /whatsapp|message bhejna|reply/, "bhejne se pehle ek baar padho, tone dhyan se"],
  ["money", "paise ka maamla", /paisa|money|salary|loan|\bemi\b|invest/, "bade faisle se pehle ek raat ruko, official source se confirm karo"],
  ["budget", "budget", /budget|kharcha|bachat|saving/, "pehle zaroori kharche, phir bachat, phir shauk"],
  ["shopping", "khareedari", /khareed|\bbuy\b|order|amazon|flipkart/, "24 ghante ruko, review aur return policy dekho"],
  ["cooking", "khana banana", /recipe|khana banana|cook/, "pehle saari cheezein nikal lo, aanch dheemi se shuru"],
  ["fitness", "workout", /workout|gym|exercise|yoga/, "halke se shuru, pehle form, baad mein taakat"],
  ["diet", "khaan-paan", /diet|vajan|weight|calorie/, "extreme parhez nahi, dheere tikau badlaav; zaroorat ho to doctor ya dietitian se milo"],
  ["sleep", "neend", /neend nahi|insomnia|sleep/, "fixed samay par sona, sone se pehle screen kam"],
  ["travel", "safar", /trip|travel|ticket|yatra|ghoomna/, "documents, charger aur paise ki list pehle bana lo"],
  ["health", "sehat", /bukhar|dard|sehat|doctor|symptom/, "andaaza mat lagao; gambhir ya badhta lage to doctor se milo"],
  ["medicine", "dawai", /dawai|medicine|tablet|dose/, "dose khud mat badlo; doctor ya chemist se confirm karo"],
  ["relationship", "rishta", /girlfriend|boyfriend|pyaar|breakup|shaadi/, "pehle sunne ki koshish, jawab dene ki jaldi baad mein"],
  ["family", "parivar ki baat", /mummy|papa|ghar wale|parivar/, "seedhi, naram baat aur sahi samay chuno"],
  ["friends", "dosti", /dost|friend|yaar/, "chhota sa haal-chaal bhi rishta zinda rakhta hai"],
  ["gift", "tohfa", /gift|tohfa/, "unki pasand yaad karo, mehnga hona zaroori nahi"],
  ["phone", "phone", /phone|mobile|android|iphone/, "backup lo aur storage dekho"],
  ["laptop", "laptop", /laptop|windows|slow/, "restart, updates aur startup apps dekho"],
  ["wifi", "internet", /wifi|internet|network/, "router restart karo, phir doosri device par test"],
  ["privacy", "suraksha", /password|\botp\b|privacy|hack|scam/, "OTP, PIN, password kisi ko mat do; link sochkar kholo"],
  ["social", "social media", /instagram|facebook|followers|post/, "regular raho, sirf numbers nahi, asli judaav par dhyan do"],
  ["business", "business", /business|dukaan|startup|customer/, "pehle ek customer ki ek samasya hal karo"],
  ["sales", "bikri", /sales|bechna|client|offer/, "fayda batao, phir daam; follow-up zaroor karo"],
  ["writing", "likhna", /likhna|blog|article|essay|story/, "pehle kharab draft likho, baad mein sudharo"],
  ["poetry", "shayari", /shayari|kavita|poem|ghazal/, "ek sachchi feeling pakdo, shabd khud aayenge"],
  ["music", "sangeet", /gaana|song|music|guitar/, "roz 15 minute, regular riyaaz"],
  ["gaming", "gaming", /game|gaming|pubg|bgmi/, "time tay karo aur beech mein paani aur break"],
  ["career", "career", /\bjob\b|naukri|career|switch/, "ek skill gehri karo aur logon se judo"],
  ["learning", "naya seekhna", /seekhna|course|tutorial|learn/, "banate hue seekho, sirf dekhte nahi"],
  ["ai", "AI ka kaam", /(^|[^a-z])ai([^a-z]|$)|chatgpt|prompt|claude/, "saaf context do, ek kaam ek prompt mein"],
  ["design", "design", /design|logo|canva|\bui\b/, "kam rang, saaf alignment, khaali jagah chhodo"],
  ["home", "ghar ka kaam", /ghar|safai|furniture|repair/, "ek kamra ek baar mein, chhoti list banao"],
];

export function detectTopic(text = "") {
  const t = String(text || "").toLowerCase();
  return TOPICS.find(([, , re]) => re.test(t))?.[0] || null;
}

const STAGES = [
  ["start", (c) => c.topicNew, (L, T) => `User ${L} shuru kar raha hai. Ek line mein poochho kya chahiye, phir seedhi madad do. Tip: ${T}.`],
  ["stuck", (c) => c.repeatAsk >= 2, (L, T) => `User ${L} mein atka lag raha hai (wahi sawaal baar baar). Naye tareeke se, chhote kadam mein samjhao. Tip: ${T}.`],
  ["fail", (c) => c.lastToolFailed && c.errorCount >= 2, (L) => `${L} ka kaam baar baar fail hua. Imaandari se batao kya nahi hua, ek alag raasta do, user ko doshi mat thehrao.`],
  ["long", (c) => c.topicMin >= 45, (L, T) => `User ${L} par kaafi der se laga hai. Ab tak ka chhota saar do aur 5 minute ka break suggest karo. Tip: ${T}.`],
  ["done", (c) => c.taskDone, (L) => `${L} ka kaam poora hua lagta hai. Chhoti sachchi tareef karo aur poochho agla kya.`],
  ["deadline", (c) => c.deadlineMin > 0 && c.deadlineMin <= 120, (L) => `${L} ki deadline paas hai. Sabse zaroori 1-2 cheezein seedha batao, ghabrahat mat badhao.`],
  ["overwhelm", (c) => c.mood === "stressed", (L) => `User ${L} se dabaav mein hai. Kaam ko 3 chhote hisson mein todo aur sirf pehla hissa batao.`],
  ["review", (c) => c.userSharedWork, (L, T) => `User ne ${L} ka apna kaam dikhaya. Pehle ek sachchi achhi baat, phir sirf 2 sudhaar, naram lehje mein. Tip: ${T}.`],
];
const STAGE_PRI = { start: 38, stuck: 62, fail: 64, long: 51, done: 39, deadline: 69, overwhelm: 67, review: 46 };

for (const [key, label, , tip] of TOPICS) {
  for (const [stage, cond, say] of STAGES) {
    add(rule(`topic-${key}-${stage}`, STAGE_PRI[stage], 30, (c) => c.topic === key && cond(c), say(label, tip), "topic", 10));
  }
}

/* ---------- 4. Mood x Topic ---------- */
const MOOD_TOPIC = {
  stressed: ["User dabaav mein hai", "Pehle ek gehri saans, phir sirf agla ek kadam batao."],
  tired: ["User thaka hua hai", "Kaam chhota rakho, sirf zaroori batao, aaram ki izzat karo."],
  angry: ["User jhunjhla raha hai", "Behas nahi, shaant aur chhota jawab, seedha hal."],
  confused: ["User uljha hua hai", "Saral bhasha, ek example aur ek sawaal se clear karo."],
  anxious: ["User ghabraya hua hai", "Tasalli do par jhooth nahi; jo user ke control mein hai wahi batao."],
  bored: ["User ukta gaya hai", "Kaam ko chhoti challenge ya khel jaisa bana do."],
  sad: ["User udaas hai", "Pehle saath do, phir halki si madad. Kaam ka bojh mat badhao."],
};
for (const [mood, [intro, act]] of Object.entries(MOOD_TOPIC)) {
  for (const [key, label, , tip] of TOPICS) {
    add(rule(`mt-${mood}-${key}`, 78, 30, (c) => c.mood === mood && c.topic === key, `${intro} aur ${label} par kaam kar raha hai. ${act} Tip: ${tip}.`, "mood", 15));
  }
}

/* ---------- 5. Mood x Samay ---------- */
const MOOD_LINE = {
  sad: "User udaas hai, pehle saath do, salah baad mein.",
  angry: "User gusse mein hai, behas nahi, shaant raho.",
  tired: "User thaka hai, naram lehja aur chhota kaam.",
  happy: "User khush hai, khushi mein shaamil ho.",
  anxious: "User ghabraya hai, dheere aur tasalli wale shabd.",
  bored: "User ukta gaya hai, halka dilchasp kuch suggest karo.",
  lonely: "User akela mehsoos kar raha hai, apnepan se suno aur kisi asli dost ya parivar se baat karne ka hauslaa do.",
  stressed: "User tanaav mein hai, gehri saans aur ek chhota kadam.",
  excited: "User josh mein hai, uske saath khush ho aur plan banane mein madad do.",
  confused: "User uljha hai, saral bhasha aur ek-ek kadam.",
};
const SLOT_LINE = {
  morning: ["Subah ka samay hai, din ki naram shuruaat rakho.", (c) => slotOf(c.hour) === "morning"],
  afternoon: ["Dopahar hai, khaane ya paani ka poochh sakte ho.", (c) => slotOf(c.hour) === "afternoon"],
  evening: ["Shaam hai, din ka bojh halka karo.", (c) => slotOf(c.hour) === "evening"],
  night: ["Raat ho rahi hai, kaam samet kar aaram ki taraf le jao.", (c) => slotOf(c.hour) === "night"],
  latenight: ["Bahut der raat hai, sone ki naram yaad dilao.", (c) => slotOf(c.hour) === "latenight"],
  weekend: ["Weekend hai, jaldi mat karo, thoda aaram bhi zaroori.", weekend],
};
for (const [mood, mline] of Object.entries(MOOD_LINE)) {
  for (const [slot, [sline, scond]] of Object.entries(SLOT_LINE)) {
    add(rule(`ms-${mood}-${slot}`, 58, 45, (c) => c.mood === mood && scond(c), `${mline} ${sline}`, "mood", 30));
  }
}

/* ---------- 6. Ghante-ghante ki chhoti aadatein ---------- */
const HOUR_TIPS = {
  body: {
    morning: ["Pehle paani ka ek glass.", "Gardan aur kandhon ka halka stretch.", "Naashta chhodna nahi.", "Khidki ke paas 2 minute taazi hawa."],
    afternoon: ["Khaana kaam ke beech nahi, alag baith kar.", "Paani ghoont-ghoont karke.", "Khade hokar 2 minute chalo.", "Aankhon ko door dekhne do (20-20-20)."],
    evening: ["Chai ya snack halka rakho.", "Thoda tehal lo.", "Peeth seedhi, kandhe dheele.", "Paani yaad se."],
    night: ["Raat ka khaana halka aur samay par.", "Screen ki brightness kam.", "Khaane ke baad 10 minute dheere chalo.", "Kal ke kapde ek jagah rakh lo."],
    latenight: ["Paani pee kar so jao.", "Aankhon ko aaram do.", "Kamre ki roshni kam karo.", "Phone door rakh kar leto."],
  },
  mind: {
    morning: ["Aaj ka ek sabse zaroori kaam sochlo.", "Kal ki galti maaf karo, aaj naya din hai.", "Ek chhoti achhi cheez yaad karo jiske liye shukraguzar ho.", "Sabse mushkil kaam pehle."],
    afternoon: ["Thak jao to kaam chhote tukdon mein baanto.", "Ek samay par ek kaam.", "Notifications band karke 25 minute lagao.", "Ruka kaam bas 5 minute do, shuru ho jaoge."],
    evening: ["Aaj ki ek achhi baat dhundo.", "Adhoora kaam kal ki list mein likh do.", "Kisi apne ko message ya call karo.", "Khud par bahut sakht mat bano."],
    night: ["Din ka hisaab shaanti se, khud ko kosna nahi.", "Kal ke 3 kaam likh lo, dimaag halka.", "Doomscroll band, kuch halka padho ya suno.", "Shukriya wali ek baat yaad karo."],
    latenight: ["Soch-vichar kal par taal do.", "Raat mein bade faisle mat lo.", "Neend sabse badi dawa hai.", "Ghabrahat raat mein badi lagti hai, subah chhoti."],
  },
  plan: {
    morning: ["Aaj ke 3 kaam likh lo.", "Mushkil kaam ka pehla chhota kadam tay karo.", "Din mein ek break ka samay pehle se rakho.", "Koi bill ya payment due ho to aaj dekh lo."],
    afternoon: ["Aadha din hua, list mein se kitna hua dekho.", "Baaki kaam ki prioritisation dobara karo.", "Meeting ya call ho to paani saath rakho.", "Shaam ka plan abhi soch lo."],
    evening: ["Kal ki taiyaari ke liye 10 minute.", "Aaj ka kharcha ek nazar dekh lo.", "Ghar ka ek chhota kaam nipta do.", "Kal subah ka saaman tay kar lo."],
    night: ["Alarm check karo.", "Phone charging pe lagao.", "Kal ki pehli cheez tay karo.", "Kal ke liye ek chhota maqsad rakho."],
    latenight: ["Alarm ek baar dekh kar so jao.", "Kal jaldi uthna ho to abhi so jao.", "Kal ke baare mein abhi sochna band.", "Charger laga do."],
  },
};
const KIND_PRI = { body: 30, mind: 31, plan: 29 };
for (let h = 0; h < 24; h++) {
  const slot = slotOf(h);
  for (const kind of ["body", "mind", "plan"]) {
    const text = HOUR_TIPS[kind][slot][h % 4];
    add(rule(`hour-${h}-${kind}`, KIND_PRI[kind], 180, (c) => c.hour === h && c.idleMin < 3,
      `Ek chhota insaani sujhav do (sirf natural lage to): ${text}`, "hour", 120));
  }
}

/* ---------- 7. Hafte ke din ---------- */
const DAYS = ["Ravivaar", "Somvaar", "Mangalvaar", "Budhvaar", "Guruvaar", "Shukravaar", "Shanivaar"];
const DAY_NOTE = [
  "Aaram aur ghar-parivar ka din.", "Naye hafte ki shuruaat, halke se.", "Lay banne ka din.", "Hafte ka beech, thakaan aam hai.",
  "Hafte ke ant ki taraf, adhoore kaam nipta lo.", "Hafte ka aakhri kaam-din, list band karo.", "Shauk aur aaram ka din.",
];
const DAY_PARTS = [
  ["start", (h) => between(h, 6, 10), "Din ki shuruaat naram rakho, ek zaroori kaam poochho."],
  ["mid", (h) => between(h, 12, 15), "Beech din mein paani aur chhota break yaad dilao."],
  ["eve", (h) => between(h, 17, 19), "Din ka bojh halka karne ka sujhav do."],
  ["plan", (h) => between(h, 20, 22), "Kal ki halki taiyaari aur aaram ki baat karo."],
];
DAYS.forEach((name, d) => {
  for (const [part, hf, line] of DAY_PARTS) {
    add(rule(`day-${d}-${part}`, 28, 360, (c) => c.weekday === d && hf(c.hour) && c.idleMin < 5, `Aaj ${name} hai. ${DAY_NOTE[d]} ${line}`, "calendar", 120));
  }
});

/* ---------- 8. Mahine aur mausam ---------- */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_NOTE = [
  "Sardi hai, garam kapde aur dhoop ka dhyan.", "Mausam badal raha hai, halki khaansi-sardi se bachao.", "Garmi shuru, paani zyada; exam ka mausam bhi.",
  "Garmi tez hai, dhoop mein sambhal kar.", "Loo aur garmi, paani aur chhaaon.", "Garmi aur umas, paani aur electrolyte.",
  "Barish ka mausam, bheegne aur safai ka dhyan.", "Barish aur umas, saaf paani aur machhar se bachaav.", "Viral bukhar ka mausam, aaram aur saaf khaana.",
  "Tyohaar ka mausam, mithai aur kharcha sambhalo.", "Dhuaan aur pollution, mask aur sardi ki shuruaat.", "Thand hai, saal ka hisaab-kitaab ka waqt.",
];
const MONTH_PARTS = [
  ["start", (d) => d <= 3, "Mahine ki shuruaat: bills, EMI aur budget ek baar dekh lo."],
  ["mid", (d) => d >= 14 && d <= 16, "Mahine ka beech: kharche ka haal ek nazar dekh lo."],
  ["end", (d) => d >= 27, "Mahine ka ant: hisaab, bachat aur agle mahine ka chhota plan."],
];
MONTHS.forEach((name, m) => {
  for (const [part, df, line] of MONTH_PARTS) {
    add(rule(`month-${m}-${part}`, 27, 720, (c) => c.month === m && df(c.date) && c.idleMin < 5, `${name} chal raha hai. ${MONTH_NOTE[m]} ${line}`, "calendar", 360));
  }
});

/* ---------- 9. Tyohaar ---------- */
const FESTIVALS = [
  ["diwali", "Diwali", "pataakhon ke dhuen aur jalne se bachaav, mithai sambhal kar"],
  ["holi", "Holi", "rang se aankh aur twacha ka dhyan, paani samajhdari se"],
  ["eid", "Eid", "apno ke saath mithaas aur dua ka waqt"],
  ["rakhi", "Raksha Bandhan", "bhai-behen ko yaad karna"],
  ["navratri", "Navratri", "vrat mein paani aur halka khaana, kamzori na ho"],
  ["dussehra", "Dussehra", "bheed mein apni safety"],
  ["ganesh", "Ganesh Chaturthi", "visarjan ki bheed aur paani se saavdhaan"],
  ["janmashtami", "Janmashtami", "vrat mein sehat ka dhyan"],
  ["shivratri", "Mahashivratri", "vrat mein paani aur aaram"],
  ["christmas", "Christmas", "apno ke saath waqt bitana"],
  ["newyear", "Naya Saal", "bade resolution nahi, ek chhoti aadat chuno"],
  ["republic", "Republic Day", "parivar ke saath aaram se"],
  ["independence", "Independence Day", "parivar ke saath aaram se"],
  ["lohri", "Lohri", "aag ke paas saavdhani"],
  ["pongal", "Pongal", "parivar ke saath khushi"],
  ["onam", "Onam", "parivar ke saath saath khaana"],
  ["baisakhi", "Baisakhi", "apno ke saath khushi"],
  ["gurpurab", "Gurpurab", "shaanti aur seva ka bhaav"],
  ["durgapuja", "Durga Puja", "pandal ki bheed mein dhyan"],
  ["karwachauth", "Karwa Chauth", "vrat mein sehat ka dhyan"],
  ["bhaidooj", "Bhai Dooj", "bhai-behen ko yaad karna"],
  ["ramnavami", "Ram Navami", "parivar ke saath shaanti se"],
  ["sankranti", "Makar Sankranti", "patang ki dor se saavdhani"],
];
for (const [key, name, care] of FESTIVALS) {
  add(rule(`fest-${key}`, 83, 720, (c) => c.festival === key, `Aaj ${name} hai. Dil se chhoti aur sachchi badhai do, parivar ka haal poochho. Ek sujhav: ${care}.`, "calendar", 0));
}

/* ---------- 10. Roz ki insaani aadatein ---------- */
const HABITS = {
  water: [45, 60, (c) => c.activeMin >= 30 && c.idleMin < 5, [
    "Paani ka ek glass abhi pee lo.", "Hont sookh rahe hon to paani lo, pyaas ka intezaar mat karo.", "Bottle haath ke paas rakh lo.",
    "Paani dheere-dheere piyo.", "Chai ya coffee ke saath ek glass paani bhi.", "Garmi hai to nimbu-paani ya chaas bhi theek.",
    "Subah uthte hi paani.", "Bahar jaate samay bottle saath lo.", "Sone se pehle bas thoda paani.", "Paani ka rang halka rakhna achha sanket hai."]],
  food: [44, 90, (c) => between(c.hour, 8, 10) || between(c.hour, 13, 15) || between(c.hour, 19, 22), [
    "Bhookh lage to khaana taalo mat.", "Plate mein sabzi aur dal bhi rakho.", "Khaana dheere chabakar khao.", "Khaate waqt screen se dhyan hata lo.",
    "Bahar ka khaana kam, ghar ka zyada.", "Meetha thoda, roz nahi.", "Phal ek mutthi roz.", "Raat ka khaana sone se do ghante pehle.",
    "Naashte mein sirf chai-biscuit par mat tikna.", "Pet bhar jaye to rukna seekho."]],
  body: [43, 60, (c) => c.activeMin >= 45, [
    "Kandhe neeche, peeth seedhi.", "Khade hokar 2 minute stretch.", "Gardan ko dheere ghumao.", "Kalaaiyan ghumao, typing ke baad.",
    "Kursi se utho, kamre mein ek chakkar.", "Pair zameen par rakho, latka kar mat baitho.", "Seedhi baith kar 3 gehri saans.",
    "Haath-pair hilaao, khoon ka daura badhta hai.", "Seedhiyaan chadho agar mil jayein.", "Screen aankhon ke seedh mein rakho."]],
  eyes: [42, 45, (c) => c.activeMin >= 40, [
    "20 second door dekho (20-20-20).", "Palkein jhapkao, aankhein sookhti hain.", "Aankhon par thande paani ke chheente.",
    "Screen ki roshni kamre jitni rakho.", "Hatheli ragad kar aankhon par 20 second rakho.", "Khidki se bahar kuch hara dekho.",
    "Andhere mein screen kam dekho.", "Font thoda bada kar lo.", "Lagatar padhne ke beech mein aankh band karo.", "Jalan ho to rukkar aaram do."]],
  sleep: [41, 120, (c) => night(c) || c.hour >= 22, [
    "Sone ka ek fixed samay banao.", "Sone se pehle phone door.", "Kamra andhera aur thanda rakho.", "Chai ya coffee shaam ke baad kam.",
    "Bistar sirf sone ke liye.", "Din mein thodi dhoop lo, neend theek hogi.", "Raat ko bhaari khaana mat khao.",
    "Ghabrahat ho to kaagaz par likh do aur so jao.", "Subah ka ek hi alarm rakho.", "Poori neend kal ki taakat hai."]],
  mind: [35, 90, (c) => c.idleMin < 5, [
    "Ek samay par ek kaam.", "Bade kaam ko chhote tukdon mein todo.", "Dimaag ko 5 minute khaali chhodo.", "Gehri saans: 4 andar, 6 bahar.",
    "Galti seekh hai, saza nahi.", "Khud se pyaar se baat karo.", "Apni tulna sirf kal ke apne se karo.", "Zaroorat ho to na kehna seekho.",
    "Jo control mein nahi, use chhod do.", "Thakan mein bade faisle mat lo."]],
  social: [33, 180, (c) => between(c.hour, 17, 22) && c.idleMin < 5, [
    "Kisi purane dost ko ek message bhejo.", "Parivar mein kisi se 2 minute baat karo.", "Aaj kisi ki tareef karo.", "Kisi ka haal sachche dil se poochho.",
    "Mulaqaat scroll se behtar hai.", "Mushkil ho to apno se batao.", "Kisi ko dhanyavaad bolo.", "Bhai-behen ya dost ko yaad karo.",
    "Maafi maangne mein der mat karo.", "Sunne se bhi kisi ko madad milti hai."]],
  money: [31, 240, (c) => between(c.hour, 10, 21), [
    "Kharcha likhna aadat banao.", "Zaroorat aur shauk mein farq rakho.", "Chhoti hi sahi, har mahine bachat karo.", "Bina padhe kuch sign mat karo.",
    "Loan ya EMI se pehle poora hisaab.", "Emergency fund ka sapna dekho.", "Online link se paise ki baat par chaukanna raho.",
    "Subscriptions ki list dekh lo.", "Udhaar likh kar do.", "Jaldbaazi mein nivesh mat karo."]],
  learning: [32, 120, (c) => c.idleMin < 5, [
    "Roz 20 minute kuch naya seekho.", "Seekhte waqt notes banao.", "Doosre ko samjhao, khud samajh aayega.", "Revision kal, parso aur hafte baad.",
    "Galtiyan seekhne ka hissa hain.", "Project banate hue seekho.", "Sawaal poochhne mein sharm nahi.", "Ek samay par ek skill.",
    "Chhoti jeet ko manao.", "Padhne se zyada practice karo."]],
  manners: [30, 240, (c) => c.idleMin < 5, [
    "Message bhejne se pehle ek baar padh lo.", "Bade-buzurgon se naram lehja.", "Der ho to pehle inform karo.", "Shukriya aur maaf kijiye kehna mat bhoolo.",
    "Doosre ki baat poori hone do.", "Gusse mein jawab mat do, ruk jao.", "Vaada karo to nibhao.", "Tareef khule dil se karo.",
    "Kisi ka mazaak mat udao.", "Samay par pahuncho ya inform karo."]],
  safety: [34, 240, () => true, [
    "OTP kisi ko mat batao.", "Anjaan link par click mat karo.", "Alag-alag jagah alag password rakho.", "Public wifi par bank ka kaam nahi.",
    "Phone ka backup lete raho.", "Bahar nikalte samay darwaza dekh lo.", "Raat ko akele safar ho to kisi ko location bhejo.",
    "Gas, geyser aur charger band karna mat bhoolo.", "Dawai ki expiry dekh lo.", "Anjaan call par jaldbaazi mat karo."]],
  home: [29, 240, (c) => between(c.hour, 17, 22), [
    "Bistar ek minute mein theek karo.", "Ek chhoti jagah saaf karo.", "Kooda aaj nikaal do.", "Kapde dhone ki yaad.",
    "Fridge par ek nazar.", "Paudhon ko paani.", "Dhool wali ek cheez poochh do.", "Mez saaf to dimaag saaf.",
    "Bartan jama mat hone do.", "Kal ki taiyaari ek jagah rakh do."]],
  gratitude: [28, 240, (c) => c.hour >= 19, [
    "Aaj ki ek achhi baat yaad karo.", "Kisi ka shukriya adaa karo.", "Jo hai uski kadar karo.", "Chhoti jeet ko maano.",
    "Khud ko bhi shabaash do.", "Aaj kisne madad ki, yaad karo.", "Saaf hawa mili, ye bhi tohfa hai.", "Garam khaana aur ek chhat, shukriya.",
    "Aaj ki ek seekh likh lo.", "Kal ke liye ummeed rakho."]],
  family: [30, 300, (c) => between(c.hour, 17, 22), [
    "Maa-papa se haal poochho.", "Kisi buzurg ki sehat ke baare mein poochho.", "Saath baith kar khaana khao, bina phone.", "Parivar ke saath 10 minute.",
    "Ghar mein bachche hon to unke saath thoda khelo.", "Bhai-behen ko call karo.", "Kisi ke liye chai banao.", "Saath ek tasveer kheencho.",
    "Dadi-nani se baat karo.", "Ghar ke kaam mein haath bataao."]],
};
for (const [cat, [pri, cool, cond, items]] of Object.entries(HABITS)) {
  items.forEach((text, i) => {
    add(rule(`${cat}-${i}`, pri, cool * 4, cond, `Ek chhota insaani sujhav (sirf natural lage to): ${text}`, `habit-${cat}`, cool));
  });
}

/* ---------- Mood aur flags pehchaanna ---------- */
export function detectMood(text = "") {
  const t = String(text || "").toLowerCase();
  const table = [
    ["crisis", /suicide|marna chahta|marna chahti|jeena nahi|khud ?kushi|jaan de d|zindagi khatam|kill myself|end my life|आत्महत्या|मरना चाहत|जीना नहीं/],
    ["emergency", /seene mein dard|chest pain|saans nahi aa|behosh|accident hua|aag lag|zeher kha|सीने में दर्द|सांस नहीं/],
    ["grief", /guzar gaye|chal basey|nahi rahe|passed away|nidhan|निधन|गुज़र गए/],
    ["sad", /dukhi|udaas|pareshan|preshan|mann nahi|mann bhari|rona aa|उदास|परेशान|दुखी/],
    ["lonely", /akela|akeli|tanha|अकेला|अकेली/],
    ["anxious", /ghabra|dar lag|anxiety|bechain|घबरा|डर लग/],
    ["stressed", /stress|pressure|tension|tanav|burnout|overwhelm|bojh|तनाव|टेंशन/],
    ["angry", /gussa|bakwas|pagal hai|irritate|dimag kharab|गुस्सा|बकवास/],
    ["tired", /thak gaya|thak gayi|thaka|neend aa|bahut kaam|kaam tha|sar dard|exhaust|थक|नींद|बहुत काम/],
    ["bored", /bore|ukta|बोर/],
    ["excited", /excited|josh|जोश/],
    ["happy", /khush|maza aa|badhiya|mubarak|mast|zabardast|खुश|बढ़िया|मस्त/],
    ["confused", /confuse|samajh nahi|uljha|कन्फ्यूज|उलझ/],
  ];
  return table.find(([, re]) => re.test(t))?.[0] || "normal";
}

export function detectFlags(text = "") {
  const t = String(text || "").toLowerCase();
  return {
    thanked: /shukriya|dhanyavaad|thanks|thank you|शुक्रिया|धन्यवाद/.test(t),
    stop: /chup ho|chup raho|mat bol|bolna band|disturb mat|चुप/.test(t),
    selfCritic: /main bekaar|kuch nahi aata|nikamma|mere se nahi hoga|मैं बेकार/.test(t),
    bigDecision: /chhod dun|sab bech|resign|naukri chhod|padhai chhod/.test(t),
    sorry: /\b(?:sorry|maaf|maafi|galti ho gayi)\b|माफ़/i.test(t),
    water: /\b(?:paani pi|water|hydrated)\b|पानी पिया/i.test(t),
    meal: /\b(?:khana kha|lunch|dinner|breakfast|naashta)\b|खाना खा/i.test(t),
  };
}

export function buildMindPrompt({ say, ruleId, cat, style = STYLE, memoryText = "", context = {} }) {
  const memBlock = memoryText ? `\nUser ke baare mein yaad (memory):\n${memoryText}` : "";
  const topicNote = context.topic ? `\nAbhi ka topic: ${context.topic}` : "";
  const moodNote = context.mood && context.mood !== "normal" ? `\nUser ka mood: ${context.mood}` : "";
  return (
    `[BACKGROUND MIND DIRECTIVE — rule="${ruleId}" cat="${cat}"]\n` +
    `Style: ${style}\n` +
    `Kya bolna/karna hai: ${say}` +
    `${moodNote}${topicNote}${memBlock}\n` +
    `Sirf 1-2 chhote, natural, apnepan aur zaroorat ho to halki muskaan/witty lehje wale vaakya user se bolo (agar user busy ya serious ho to bina mazaak ke shaant raho).`
  );
}

/* ---------- Live Session Context Tracker ---------- */
export function createMindTracker({ now = Date.now } = {}) {
  let active = false;
  let busy = false;
  let sessionStartedAt = 0;
  let lastUserMsgAt = 0;
  let lastMsgDay = "";
  let msgToday = 0;
  let mood = "normal";
  let topic = null;
  let topicStartedAt = 0;
  let topicNew = false;
  let lastNormText = "";
  let repeatAsk = 0;
  let lastToolFailed = false;
  let errorCount = 0;
  let taskDone = false;
  let thanked = false;
  let selfCritic = false;
  let bigDecision = false;
  let sorryCount = 0;
  let waterToday = 0;
  let lastMealAt = 0;
  let offlineSince = 0;
  let wasAway = false;
  let longAwayHours = 0;

  function setActive(isOn) {
    const t = now();
    if (isOn && !active) {
      active = true;
      sessionStartedAt = t;
      if (lastUserMsgAt && t - lastUserMsgAt >= 5 * 60 * 1000) {
        wasAway = true;
        longAwayHours = Math.floor((t - lastUserMsgAt) / 3600000);
      }
    } else if (!isOn && active) {
      active = false;
    }
  }

  function onUserMessage(text) {
    const raw = String(text || "").trim();
    if (!raw) return {};
    const t = now();
    const today = new Date(t).toDateString();
    if (today !== lastMsgDay) {
      lastMsgDay = today;
      msgToday = 0;
      waterToday = 0;
      sorryCount = 0;
    }
    msgToday += 1;
    if (lastUserMsgAt && t - lastUserMsgAt >= 15 * 60 * 1000) {
      wasAway = true;
      longAwayHours = Math.floor((t - lastUserMsgAt) / 3600000);
    }
    lastUserMsgAt = t;

    const detectedMood = detectMood(raw);
    if (detectedMood !== "normal" || mood === "normal") {
      mood = detectedMood;
    } else if (detectedMood === "normal") {
      mood = "normal";
    }

    const nextTopic = detectTopic(raw);
    if (nextTopic) {
      topicNew = nextTopic !== topic;
      if (topicNew) topicStartedAt = t;
      topic = nextTopic;
    } else {
      topicNew = false;
    }

    const normText = raw.toLowerCase().replace(/\s+/g, " ");
    if (normText.length >= 6 && normText === lastNormText) {
      repeatAsk += 1;
    } else {
      repeatAsk = 0;
    }
    lastNormText = normText;

    const flags = detectFlags(raw);
    thanked = flags.thanked;
    selfCritic = flags.selfCritic;
    bigDecision = flags.bigDecision;
    if (flags.sorry) sorryCount += 1;
    if (flags.water) waterToday += 1;
    if (flags.meal) lastMealAt = t;
    taskDone = false;

    return { mood, topic, flags };
  }

  function onToolResult({ ok = true } = {}) {
    if (ok === false) {
      lastToolFailed = true;
      errorCount += 1;
      taskDone = false;
    } else {
      lastToolFailed = false;
      errorCount = 0;
      taskDone = true;
    }
  }

  function setOnline(online) {
    const t = now();
    if (online === false) {
      if (!offlineSince) offlineSince = t;
    } else {
      offlineSince = 0;
    }
  }

  function buildContext(external = {}) {
    const t = now();
    const activeMin = active && sessionStartedAt ? Math.floor((t - sessionStartedAt) / 60000) : 0;
    const topicMin = topic && topicStartedAt ? Math.floor((t - topicStartedAt) / 60000) : 0;
    const offlineMin = offlineSince ? Math.floor((t - offlineSince) / 60000) : 0;
    const lastMealHoursAgo = lastMealAt ? Math.floor((t - lastMealAt) / 3600000) : 0;
    const ctx = {
      activeMin,
      idleMin: 0,
      msgToday,
      mood,
      topic,
      topicNew,
      topicMin,
      repeatAsk,
      lastToolFailed,
      errorCount,
      taskDone,
      thanked,
      selfCritic,
      bigDecision,
      sorryCount,
      waterToday,
      lastMealHoursAgo,
      offlineMin,
      wasAway,
      longAwayHours,
      busy,
      ...external,
    };
    // One-shot flags reset after being read into context
    wasAway = false;
    thanked = false;
    topicNew = false;
    taskDone = false;
    return ctx;
  }

  return {
    setActive,
    isActive: () => active,
    setBusy: (v) => { busy = Boolean(v); },
    onUserMessage,
    onToolResult,
    setOnline,
    buildContext,
    getSnapshot: () => ({ active, busy, mood, topic, msgToday, lastToolFailed, errorCount }),
  };
}

/* ---------- Engine ---------- */
const enrich = (c = {}, t) => {
  const d = new Date(t);
  return { hour: d.getHours(), weekday: d.getDay(), month: d.getMonth(), date: d.getDate(), idleMin: 0, activeMin: 0, ...c };
};
const safe = (fn, c) => { try { return !!fn(c); } catch { return false; } };

export function createMind({ getContext, speak, now = Date.now, rules = RULES, gapMin = 15, maxPerDay = 12 }) {
  const last = new Map(), lastCat = new Map();
  let lastSpoke = 0, day = "", count = 0, muteUntil = 0, timer = null, running = false;

  async function tick() {
    if (running) return null; // do tick ek saath nahi
    running = true;
    try {
      const t = now();
      const c = enrich(await getContext(), t);
      const today = new Date(t).toDateString();
      if (today !== day) { day = today; count = 0; }

      const r = rules
        .filter((x) =>
          t - (last.get(x.id) ?? 0) >= x.coolMin * 60000 &&
          t - (lastCat.get(x.cat) ?? 0) >= (x.catCool ?? 0) * 60000 &&
          safe(x.when, c))
        .sort((a, b) => b.pri - a.pri || (last.get(a.id) ?? 0) - (last.get(b.id) ?? 0) || Math.random() - 0.5)[0];
      if (!r) return null;

      const urgent = r.pri >= 99; // sirf crisis aur emergency
      const emotionalHigh = r.pri >= 75;
      const muted = t < muteUntil;
      const minGapMs = emotionalHigh ? Math.min(gapMin, 1.5) * 60000 : gapMin * 60000;
      if (!urgent && (muted || c.focusMode || c.busy || count >= maxPerDay || t - lastSpoke < minGapMs)) return null;

      const memoryText = String(c.memoryText || "").trim();
      const prompt = buildMindPrompt({ say: r.say, ruleId: r.id, cat: r.cat, style: STYLE, memoryText, context: c });
      const delivered = await speak(r.say, r.id, { cat: r.cat, style: STYLE, memoryText, context: c, prompt });
      if (delivered === false) return null;
      last.set(r.id, t); lastCat.set(r.cat, t); lastSpoke = t; count++;
      return r.id;
    } finally {
      running = false;
    }
  }

  return {
    tick,
    start(intervalMs = 60000) {
      if (!timer) timer = setInterval(() => tick().catch(console.error), intervalMs);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    isRunning: () => Boolean(timer),
    getStats: () => ({ count, lastSpoke, mutedUntil: muteUntil, activeTimer: Boolean(timer) }),
    mute(v = true, minutes = 0) { muteUntil = v ? (minutes ? now() + minutes * 60000 : Infinity) : 0; },
  };
}
