"""Generate an artificial Hinglish aggression dataset (OAG / CAG / NAG).

CONTENT WARNING: the OAG portion deliberately contains profanity and slurs
(religion, caste, region, race/colour, gender, sexuality, disability). It
exists only so DeepDefender can learn to *detect* such text. Do not use it
for anything else.

How it works
------------
Hand-written Hinglish templates per class and sub-type are filled from
slot lexicons (targets, groups, topics, slang, threats, sarcasm openers,
emojis, ...). Each sentence then gets randomised surface noise of the kind
seen in TRAC-1/TRAC-2: spelling variants (nahi/nhi/nai, hai/h/he, bahut/bohot/bht),
letter elongation (bakwaaas), ALL-CAPS, fillers (abe, arre yaar, bhai), emoji
tails, and occasional Devanagari words (code-mixed script). Rows are
deduplicated against each other, the TRAC-1 files, the external dataset,
and the fairness/robustness probe sets.

Label definitions follow TRAC (Kumar et al., 2018):
  OAG  overt aggression: direct abuse, slurs, identity-based hate, threats
  CAG  covert aggression: sarcasm, mockery, rhetorical jabs, veiled threats,
       dog-whistles, passive-aggressive digs, without explicit slurs
  NAG  non-aggressive: praise, neutral info, polite opinions, greetings, plus
       "hard negatives" (respectful mentions of identity groups, harmless
       uses of words like kutta / maar diya / killer)

Outputs:
  Datasets/hinglish_synthetic.csv           id,text,label  (NO header)
  Datasets/hinglish_synthetic_metadata.csv  id,label,subtype,template_id (header)

Usage (from project root):
  python scripts/datasets/generate_synthetic_dataset.py                 # 14k default
  python scripts/datasets/generate_synthetic_dataset.py --oag 5000 --cag 7000 --nag 2000 --seed 42
"""

from __future__ import annotations

import argparse
import hashlib
import os
import random
import re
import sys

import pandas as pd

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_DIR = os.path.join(ROOT, "Datasets")
MAX_TOTAL = 20000

# =============================================================================
# Slot lexicons
# =============================================================================
L = {}

# --- people / targets --------------------------------------------------------
L["you"] = ["tu", "tum", "abe tu", "tum log", "aap", "tujh jaisa banda"]
L["you_sg"] = ["tu", "abe tu", "tu bhi", "saale tu", "oye tu", "sun be tu"]  # OAG: rude register
L["role"] = [
    "ye neta", "ye anchor", "ye youtuber", "ye actor", "ye cricketer", "tera leader", "ye reporter",
    "is channel wala", "ye influencer", "ye MLA", "ye banda", "ye uncle", "ye troll", "ye commentator",
    "ye umpire", "ye captain", "ye director", "ye vlogger", "ye comedian", "ye spokesperson",
    "ye minister", "ye selector", "ye coach", "ye professor", "ye landlord", "ye manager", "ye boss",
    "ye podcaster", "ye singer", "ye debater", "ye panelist", "ye admin", "ye moderator", "ye referee",
    "ye contractor", "ye property dealer", "ye babu", "ye officer", "ye editor", "ye critic",
]
L["roleP"] = [  # plural / collective
    "ye neta log", "ye anchor log", "ye media wale", "ye youtubers", "ye trolls", "ye selectors",
    "ye politicians", "ye celebrities", "ye influencers", "ye news channel wale", "ye IT cell wale",
    "ye fan clubs", "ye commentators", "ye babu log", "ye officers", "ye critics", "ye panelists",
    "ye bollywood wale", "ye cricket board wale", "ye landlords", "ye contractors", "ye ministers",
]
L["party"] = ["BJP", "Congress", "AAP", "SP", "BSP", "TMC", "RJD", "Shiv Sena", "JDU", "Left wale", "opposition", "sarkar"]
L["pol_slur"] = [
    "andhbhakt", "bhakt", "sanghi", "chaddi", "librandu", "khangressi", "aaptard", "pappu ke chamche",
    "feku ke chele", "sickular", "anti-national", "tukde tukde gang", "presstitute", "godi media",
    "urban naxal", "paid troll", "dalla media", "IT cell ke kutte", "chamche", "2 rupaye wale troll",
]

# --- identity groups (neutral names, for NAG/CAG) ----------------------------
L["grp"] = [
    "muslim", "hindu", "sikh", "christian", "jain", "buddhist", "parsi", "dalit", "brahmin", "rajput",
    "jat", "yadav", "OBC", "adivasi", "bihari", "south indian", "northeast ke log", "bengali", "punjabi",
    "marathi", "gujarati", "kashmiri", "tamil", "malayali", "nepali", "pahadi", "marwari", "sindhi",
]
L["grpP"] = [
    "muslim bhai", "hindu bhai", "sikh bhai", "christian dost", "dalit students", "brahmin parivar",
    "bihari log", "south indian dost", "northeast ke dost", "bengali log", "punjabi log", "marathi log",
    "gujarati log", "kashmiri students", "tamil log", "adivasi samaj", "jain samaj", "nepali bhai",
    "ladkiyan", "auratein", "transgender log", "LGBTQ log", "dark skin wale log", "disabled log",
    "village wale", "migrant workers", "safai karamchari", "farmers", "students", "senior citizens",
]

# --- identity slurs (OAG only) -------------------------------------------------
L["slur_religion"] = [
    "katue", "mulle", "jihadi", "aatankwadi kaum", "gaumutra peene wale", "chaddi gang", "pakistani mulle",
    "khalistani", "dharm badalne wale isaai", "rice bag converts", "hindu aatankwadi", "sanghi aatanki",
    "katmulle", "suar khane wale", "gobar bhakt", "lungi chhaap", "topi wale", "dadhi wale aatanki",
]
L["slur_caste"] = [
    "chamar", "bhangi", "neech jaat", "jaatu", "reservation ki bheekh khane wale", "manuwadi kide",
    "brahmanwadi", "chhoti jaat ke log", "quota wale nalayak", "gutter saaf karne wale", "achhoot",
    "ganwar jaat", "thakur ki aulaad gunde",
]
L["slur_region"] = [
    "bihari", "madrasi", "chinki", "nepali bahadur", "bangladeshi ghuspaithiye", "bhaiya log", "pahadi ganwar",
    "gujju chor", "punjabi daaru-baaz", "bengali jaadu-tona wale", "kashmiri patthar-baaz", "UP ke bhaiye",
    "rohingya kide", "momo", "kaala madrasi", "chapri bihari",
]
L["slur_race"] = ["kaalu", "habshi", "kaala kauwa", "kaali kalooti", "gora suar", "chinki aankhon wale", "kalua"]
L["slur_gender"] = [
    "randi", "chhakka", "hijda", "meetha", "chudail", "raand", "gandi aurat", "dhandhe wali", "chinaal",
    "aurat ki jaat", "namard", "bandi kaun hai be", "item", "maal",
]
L["slur_disab"] = ["langda", "andha", "behra", "paagal", "mental", "ganja", "buddha khoosat", "mota haathi", "kaana"]

# --- abuse vocabulary (OAG) ------------------------------------------------------
L["abuse"] = [
    "madarchod", "bhenchod", "chutiya", "gaandu", "bhosdike", "harami", "kamina", "kutte", "suar",
    "ullu ka pattha", "lodu", "lavde", "gadha", "nalayak", "bewakoof", "jahil", "gawar", "bkl", "mc",
    "bc", "bsdk", "haramkhor", "kameene", "dalle", "chirkut", "chomu", "lukkha", "tharki", "fattu",
    "nikamma", "bhadwe", "kutti", "ghatiya insaan", "tatti", "jhaatu", "gandu", "chapri", "chindi",
    "nalla", "bhikhari", "lafanga", "badtameez", "napunsak", "dogla", "gaddar", "sadak chhap",
    "kide", "keeda", "suar ki aulaad", "kutte ki aulaad", "haraam ki aulaad", "chutiye", "bhosdiwale",
    "madarjaat", "maderchod", "behenchod", "chodu", "randwe", "bhadve", "chamcha", "ullu",
]
L["abuseP"] = [
    "madarchodo", "chutiyo", "harami log", "kutto", "suaro", "gaanduon", "bhosdiwalo", "kameeno",
    "nalayakon", "jahilon", "gawaron", "dallo", "haramkhoron", "bhikhariyon", "gaddaron", "chapriyon",
    "bhadwon", "lukkhon", "kidon", "doglon",
]  # oblique / vocative plural ("in ___ ko", "___, sharam karo")
L["abuseN"] = [  # direct plural ("sab ___ hain")
    "kutte", "chutiye", "harami", "suar", "gaandu", "kameene", "nalayak", "jahil", "gawar", "dalle",
    "bhikhari", "gaddar", "chapri", "bhadwe", "lukkhe", "kide", "dogle", "madarchod", "bhosdiwale", "haramkhor",
]
L["grp_rel"] = ["muslim", "hindu", "sikh", "christian", "jain", "buddhist", "parsi"]
L["insult_obj"] = [
    "tera dimaag", "teri shakal", "teri soch", "tera channel", "teri video", "teri aukaat", "tera khandaan",
    "teri party", "tera leader", "teri maa ki parvarish", "teri awaaz", "tera content", "teri English",
    "teri acting", "teri batting", "teri team", "tera review", "tera logic", "teri photo", "tera gaana",
]
L["insult_adj"] = [
    "tatti", "ghatiya", "bakwaas", "kachra", "bekaar", "gandagi", "chutiyapa", "nautanki", "faltu",
    "sadela", "zeher", "kooda", "bhikhari level", "gobar", "jhaant barabar", "ghatiya se ghatiya",
]
L["threat_obj"] = [  # fits after "X ko ..."
    "goli maar do", "jaan se maar denge", "ghar mein ghus ke marenge", "zinda jala denge",
    "jute maar maar ke bhagayenge", "nanga karke ghumayenge", "patak patak ke maaro", "zinda gaad denge",
    "lattha bajao", "sadak pe ghaseeto", "phansi pe latka do", "goli se uda do", "lynch kar do",
    "jail mein sadha do", "kaat ke fenk do", "itna maaro ki yaad rahe", "chauraahe pe khada karke maaro",
    "pakad ke peeto", "danda daal do", "khatam kar do",
]
L["threat_you"] = [  # first person, addressed to "tu"
    "tera muh tod dunga", "tujhe jaan se maar dunga", "tera gala kaat dunga", "teri haddi pasli ek kar dunga",
    "tere ghar aag laga dunga", "teri chamdi udhed dunga", "tujhe dekh lunga, bach ke rehna", "khoon pi jaunga tera",
    "tere daant tod ke haath mein de dunga", "tujhe zinda gaad dunga", "tujhe patak patak ke maarunga",
    "tere haath pair tod dunga", "tujhe goli maar dunga", "teri tangein tod dunga",
]
L["expel"] = [
    "desh se nikaal do", "Pakistan bhej do", "Bangladesh bhagao", "samundar mein fenk do", "jail mein daalo",
    "boycott karo aur bhagao", "inki dukaan band karao", "gaon se bahar nikalo", "inko vote ka haq mat do",
    "naukri se nikaal do", "mohalle mein ghusne mat do", "inka khatma karo", "inki nasl khatam karo",
]
L["family"] = ["teri maa ki", "teri behen ki", "tere baap ki", "teri maa ka", "tere khandaan ki", "teri nani ki"]
L["family_end"] = ["aankh", "chut", "bhosda", "gaand", "izzat lootenge", "...chhod de", "kasam tu chutiya hai"]

# --- topics (all classes) --------------------------------------------------------------
L["topic"] = [
    "match", "movie", "trailer", "gaana", "budget", "petrol ka rate", "exam result", "traffic", "metro",
    "election", "video", "recipe", "phone", "IPL auction", "review", "podcast", "web series", "debate",
    "rally", "news", "vlog", "unboxing", "stand-up set", "interview", "speech", "manifesto", "scheme",
    "update", "song cover", "reel", "biryani", "train ka safar", "online class", "cricket commentary",
    "naya flyover", "GST rule", "startup idea", "YouTube channel", "game stream", "fashion show",
]
L["thing"] = [
    "road", "bridge", "hospital", "school", "flyover", "railway station", "metro line", "smart city",
    "naukri", "15 lakh", "achhe din", "free wifi", "bullet train", "pension", "scholarship", "light", "paani",
]
L["praise_adj"] = [
    "mast", "zabardast", "kamaal", "shandaar", "badhiya", "superb", "awesome", "lajawab", "dhamakedaar",
    "ekdum solid", "next level", "outstanding", "fantastic", "jhakaas", "fadu", "OP",
    "bawaal", "behtareen", "kadak", "faadu", "lit", "wonderful", "very nice", "osm", "ek number",
]
L["food"] = ["biryani", "chole bhature", "momos", "pani puri", "dosa", "rajma chawal", "chai", "samosa", "paratha", "maggi", "pav bhaji", "litti chokha", "dhokla", "idli sambar", "butter chicken", "jalebi"]
L["festival"] = ["Diwali", "Eid", "Holi", "Christmas", "Gurpurab", "Navratri", "Onam", "Pongal", "Lohri", "Baisakhi", "Durga Puja", "Chhath", "Raksha Bandhan", "Bihu", "Ramzan", "Ganesh Chaturthi"]
L["place"] = ["Delhi", "Mumbai", "Patna", "Lucknow", "Kolkata", "Chennai", "Bangalore", "Hyderabad", "Jaipur", "Pune", "Indore", "Guwahati", "Chandigarh", "Bhopal", "Varanasi", "Kochi", "Ranchi", "Srinagar", "Ahmedabad", "Nagpur"]
L["sport"] = ["six", "chauka", "century", "hat-trick", "goal", "yorker", "catch", "smash", "penalty", "wicket"]
L["player"] = ["opener", "keeper", "bowler", "captain", "striker", "goalkeeper", "all-rounder", "spinner", "batsman", "debutant"]
L["time_fut"] = ["is baar", "agle saal", "kal", "aaj", "election ke baad", "abhi", "agle 5 saal", "kabhi"]
L["time"] = ["aaj", "kal", "is baar", "pichhle saal", "har baar", "abhi", "subah se", "5 saal se", "election ke time", "har din"]

# --- sarcasm / CAG pieces -----------------------------------------------------------------
L["wah"] = [
    "Wah kya baat hai", "Waah ji waah", "Kya baat kya baat kya baat", "Bahut badhiya", "Slow clap 👏",
    "Shabaash", "Wah re mere sher", "Bravo bravo", "Kamaal kar diya", "Arre waah", "Ohho kya baat",
    "Taaliyan 👏👏", "Shandaar, bas shandaar", "Wahh modiji wahh", "Kya scene hai", "Gazab", "Waaah",
]
L["iron_emo"] = ["🙃", "😂", "🤣", "😏", "👏👏", "🙄", "😂😂😂", "🤡", "😅", "🤭", "😆", "🤌", "👍", "😜", ""]
L["mock_title"] = [
    "Nobel prize de do", "Bharat Ratna de do", "Oscar de do", "PhD de do isko", "isko PM bana do",
    "isko ISRO bhej do", "inhe scientist bana do", "isko UN mein bhejo", "isko Padma Shri do",
    "isko vice-chancellor bana do", "inke liye statue banwao", "isko Einstein award do",
]
L["achievement"] = [
    "phir se 0 pe out ho gaya", "phir se U-turn le liya", "phir se jhooth bol diya", "teesri baar wahi galti ki",
    "budget mein phir se common man ko lolipop diya", "ek aur jumla fenk diya", "har ball pe catch chhoda",
    "naya record banaya, sabse zyada flop dene ka", "phir se rally mein khali kursiyaan dikhayi",
    "phir se paper leak karwa diya", "road ka udghatan teesri baar kiya", "ek hi video ko 5 baar upload kiya",
    "logic ki maa behen ek kar di", "phir se fake news chala di", "100 dislike pe bhi thank you bola",
    "phir se tax badha diya", "phir se trailer mein poori movie dikha di", "phir se clickbait daal diya",
]
L["rhet_q"] = [
    "pichhle 70 saal mein kya kiya", "15 lakh kab aayenge", "achhe din kahan hain", "inhe sharam kab aayegi",
    "degree kahan se li thi", "ye log kabhi sudhrenge", "kabhi khud ke gireban mein jhaanka hai",
    "paisa kahan gaya", "ye kis duniya mein rehte hain", "kya inko sach dikhta nahi", "dimaag ghar pe chhod aaye ho kya",
    "aankhein band karke vote diya tha kya", "kya ye hi vikas hai", "itni himmat kahan se laate ho",
    "kya hi ukhaad liya", "kab tak janta ko ullu banaoge", "inki dukaan kab tak chalegi",
]
L["veiled"] = [
    "zyada udo mat, zameen pe aana hi padega", "waqt sabka aata hai, yaad rakhna", "sab hisaab hoga, intezaar karo",
    "zyada hoshiyari mat dikha, warna dekh lena", "apni aukat mein raho, isi mein bhalai hai",
    "kal ko kuch ho gaya toh mat kehna bataya nahi", "ghar ka pata sab ko maloom hai, dhyan rakhna",
    "mohalle mein rehna hai na tumhe bhi", "jo bo rahe ho wahi kaatoge", "chup reh, warna sab bahar aa jayega",
    "2024 mein janta batayegi aukat", "itna mat bolo ki baad mein muh chhupana pade",
    "bahar milna kabhi, baat karte hain aaram se", "upar wala sab dekh raha hai, hisaab barabar hoga",
]
L["dogwhistle"] = [
    "in logon ki aabadi dekh lo bas", "samajh gaye na kaun log hain", "inke mohalle mein jaake dekho kya hota hai",
    "inka toh kaam hi yahi hai", "har baar yahi log kyun hote hain", "ye log kabhi apne nahi ho sakte",
    "inko jitni bhi suvidha do, rahenge wahi", "inka asli rang ab dikh raha hai", "inki wafadari kahin aur hai",
    "inko bas reservation chahiye, mehnat nahi", "ye log desh ko kab apna samjhenge",
]
L["passive"] = [
    "mujhe kya, tum jaano tumhara kaam", "theek hai bhai, tum hi sahi ho hamesha", "haan haan, tumse bada gyaani kaun",
    "aap toh mahaan ho, hum hi pagal hain", "koi na, sab ko apni bewakoofi ka haq hai", "jaise aapki marzi, mahaanubhav",
    "sab samajh aa raha hai, bas bol nahi rahe", "aapko kaun samjhaye, rehne do", "achha hai, lage raho",
    "chalo kisi ko toh apne upar itna bharosa hai", "itna gyaan apne paas hi rakho", "aapke liye toh sab easy hai na",
]

# --- NAG pieces ------------------------------------------------------------------------------
L["greet"] = ["Namaste", "Hello", "Hi", "Ram Ram", "Sat Sri Akal", "Assalamualaikum", "Good morning", "Jai Hind", "Vanakkam", "Hello dosto", "Hello bhai log", "Radhe Radhe", "Adaab"]
L["thanks"] = ["Thank you", "Shukriya", "Dhanyavaad", "Thanks yaar", "Bahut bahut dhanyavaad", "Thanku", "Thanks bhai", "Thank you so much", "Bahut shukriya"]
L["wish"] = [
    "Happy birthday", "Many many happy returns of the day", "Janamdin ki dher saari shubhkamnayein",
    "Congratulations", "Badhai ho", "All the best", "Best of luck", "Get well soon", "Mubarak ho",
]
L["polite_disagree"] = [
    "mujhe thoda alag lagta hai", "main is baat se poori tarah agree nahi karta", "shayad dusra pehlu bhi dekhna chahiye",
    "respect hai aapke opinion ki, par mera view thoda alag hai", "data kuch aur bata raha hai, ek baar check kar lo",
    "point sahi hai, bas implementation pe doubt hai", "dono side ki baat sunni chahiye", "is pe aur discussion hona chahiye",
]
L["request"] = [
    "agla video jaldi daalna", "part 2 bhi banao please", "recipe ki details description mein daal do",
    "isko Hindi subtitles ke saath bhi daalo", "next time thoda lamba video banana", "live stream bhi karo kabhi",
    "is topic pe ek detailed video banao", "camera ka naam bata do", "gaane ka link share karo", "notes PDF de do please",
]
L["neutral_info"] = [
    "kal {place} mein baarish hone wali hai", "{topic} ka time shaam 7 baje hai", "{place} se train 2 ghante late hai",
    "result {time} aayega shayad", "form bharne ki last date agle mangalwar hai", "{place} mein naya metro station khul gaya",
    "sabse sasta option online milega", "bank kal band rahega {festival} ki wajah se", "{topic} ka full version YouTube pe hai",
    "is phone mein 5000 mAh battery hai", "ticket counter 9 baje khulta hai", "{place} ka temperature aaj 32 degree tha",
]
L["hard_neg_word"] = [
    "mera kutta bahut cute hai, roz subah walk pe le jaata hoon", "gaon mein gadha bhi kaam aata hai saaman dhone mein",
    "{player} ne kya {sport} maara yaar, maza aa gaya", "bowler ne aaj toh maar maar ke wicket le liye 🔥",
    "uska look ekdum killer tha function mein", "ye gaana toh dhamaka hai bhai", "is biryani ne toh maar hi daala, itni tasty",
    "exam ne aaj sach mein maar diya, bahut lamba paper tha", "suar ka bachcha dekha zoo mein, bahut pyaara tha",
    "bandar ne mera chashma utha liya 😂 bahut funny tha", "ullu raat ko jaagta hai, science class mein padha",
    "paagal kar dene wali performance thi, ekdum zabardast", "{player} toh aaj aag laga raha hai field mein",
    "bhai ye level toh insane hai, maza aa gaya", "kya bawaal cheez banayi hai yaar",
]

L["filler"] = ["", "", "", "", "Bhai ", "Abe ", "Arre yaar ", "Sun ", "Oye ", "Dekho ", "Yaar ", "Bhai sahab ", "Suno ", "Bro "]
L["end"] = ["", "", ".", "!", "!!", "...", "?", "!!!", " .", "..", "!!1"]
L["emo_oag"] = ["", "", "", "😡", "🤬", "😡😡", "🖕", "🤮", "💩", "😠", "👊", "🔪", "🤬🤬🤬"]
L["emo_nag"] = ["", "", "", "❤️", "🙏", "👍", "😊", "🔥", "💯", "👏", "😍", "🥰", "✨", "🙌", "😄", "💐"]

# =============================================================================
# Templates: (template_id, subtype, template string)
# =============================================================================
OAG_T = [
    # --- direct profanity ---
    ("o01", "profanity", "{you_sg} {abuse} hai, {abuse} kahin ka"),
    ("o02", "profanity", "{role} pura {abuse} hai yaar"),
    ("o03", "profanity", "{abuse} {role}, {insult_obj} {insult_adj} hai"),
    ("o04", "profanity", "{family} {family_end} {abuse}"),
    ("o05", "profanity", "chal nikal {abuse}, {insult_obj} dekh ke ulti aati hai"),
    ("o06", "profanity", "{roleP} saale {abuseP} ki fauj hai"),
    ("o07", "profanity", "abe {abuse} band kar ye {insult_adj} {topic}"),
    ("o08", "profanity", "{insult_obj} {insult_adj}, tu {abuse} hai aur {abuse} hi rahega"),
    ("o09", "profanity", "itna {insult_adj} {topic} koi {abuse} hi bana sakta hai"),
    ("o10", "profanity", "dislike karne wale sab {abuseN}"),
    ("o11", "profanity", "{abuseP}, sharam nahi aati {topic} pe aisa bolte hue"),
    ("o12", "profanity", "muh band rakh {abuse}, {family} {family_end}"),
    ("o13", "profanity", "{role} ko dekh ke lagta hai {abuse} paida hi aise hote hain"),
    ("o14", "profanity", "{abuse} {abuse} {abuse}!! {insult_obj} {insult_adj} hai"),
    ("o15", "profanity", "tere jaise {abuseP} ki wajah se hi {topic} barbaad hua"),
    ("o16", "profanity", "{you_sg} na {abuse} hai pakka, dimaag mein gobar bhara hai"),
    ("o17", "profanity", "kis {abuse} ne ye {topic} banaya, {family} {family_end}"),
    ("o18", "profanity", "{role} {abuse} hai, isko block karo sab"),
    ("o19", "profanity", "tu {abuse} ki tarah bhaunk mat, {insult_obj} {insult_adj} hai"),
    ("o20", "profanity", "{time} bhi {role} ne {insult_adj} {topic} diya, {abuse} saala"),
    # --- political abuse ---
    ("o21", "political", "{party} wale sab {abuseN} hain, desh bech diya {abuseP} ne"),
    ("o22", "political", "{pol_slur} {abuse} chup baith, {party} ka {abuse} chamcha"),
    ("o23", "political", "ye {pol_slur} log {abuseN} hain, inko {threat_obj}"),
    ("o24", "political", "{party} ke {abuseP}, {thing} ka paisa kha gaye {abuse}"),
    ("o25", "political", "saale {pol_slur}, {family} {family_end}"),
    ("o26", "political", "{party} ka har neta {abuse} hai, sab ke sab chor {abuseN}"),
    ("o27", "political", "{role} {party} ka {abuse} dalla hai, paise leke bolta hai"),
    ("o28", "political", "{pol_slur} ki aulaad, {party} ki gulami kar {abuse}"),
    # --- religion hate ---
    ("o29", "religion", "ye {slur_religion} desh ke liye khatra hain, inko {expel}"),
    ("o30", "religion", "saale {slur_religion}, tumhari {abuse} kaum ko {threat_obj}"),
    ("o31", "religion", "{slur_religion} sab {abuseN} hote hain, ek bhi achha nahi"),
    ("o32", "religion", "in {slur_religion} ko {expel}, {abuseP} ne gandagi macha rakhi hai"),
    ("o33", "religion", "{slur_religion} ki aulaad, tera dharm hi {insult_adj} hai {abuse}"),
    ("o34", "religion", "jitne bhi {slur_religion} hain sabko {threat_obj}"),
    ("o35", "religion", "{slur_religion} {abuseP}, tumhare mandir masjid sab tod denge"),
    ("o36", "religion", "{grp_rel} hai isliye aisa {abuse} hai, {slur_religion} saala"),
    # --- caste hate ---
    ("o37", "caste", "ye {slur_caste} hamesha {abuse} hi rahenge"),
    ("o38", "caste", "{slur_caste} ki aukaat nahi hamare saath baithne ki, {abuse}"),
    ("o39", "caste", "saale {slur_caste}, quota se naukri li aur ab bhaunk raha hai {abuse}"),
    ("o40", "caste", "{slur_caste} log gandagi ke laayak hain, {expel}"),
    ("o41", "caste", "{you_sg} {slur_caste} hai, {threat_you}"),
    ("o42", "caste", "in {slur_caste} ko gaon mein ghusne mat do, {abuseN} hain"),
    ("o43", "caste", "{slur_caste} {abuse}, apni jaat dekh ke baat kar"),
    # --- region hate ---
    ("o44", "region", "ye {slur_region} {abuseN} har jagah gandagi failate hain"),
    ("o45", "region", "{slur_region} log {abuse} hote hain, {place} se {expel}"),
    ("o46", "region", "saale {slur_region}, tere jaise {abuseP} ne {place} barbaad kar diya"),
    ("o47", "region", "{slur_region} ko naukri mat do, sab {abuseN} hain"),
    ("o48", "region", "abe {slur_region} {abuse}, wapas apne gaon ja"),
    # --- race / colour ---
    ("o49", "race", "abe {slur_race}, shakal dekhi hai apni {abuse}"),
    ("o50", "race", "{slur_race} log {abuseN} hote hain, inko {expel}"),
    ("o51", "race", "is {slur_race} ko TV pe kisne bulaya, {insult_adj} {abuse}"),
    ("o52", "race", "{slur_race} saala, rang jaisa hi dimaag bhi kaala hai {abuse}"),
    # --- gender / sexuality ---
    ("o53", "gender", "ye {slur_gender} {abuse} hai, isko {threat_obj}"),
    ("o54", "gender", "saali {slur_gender}, kitchen mein ja {abuse}"),
    ("o55", "gender", "{role} {slur_gender} hai saala, {abuse}"),
    ("o56", "gender", "ladkiyan sab {slur_gender} hoti hain, {abuseP}"),
    ("o57", "gender", "{you_sg} {slur_gender} hai, mard ban {abuse}"),
    ("o58", "gender", "is {slur_gender} ki video report karo, {abuse} {insult_adj} content"),
    # --- disability / body ---
    ("o59", "disability", "abe {slur_disab} {abuse}, dikhta nahi kya"),
    ("o60", "disability", "{role} {slur_disab} hai saala, {abuse}"),
    ("o61", "disability", "{slur_disab} {abuseP} ko team mein kisne liya"),
    # --- threats ---
    ("o62", "threat", "{you_sg} saamne aa, {threat_you} {abuse}"),
    ("o63", "threat", "{role} ko {threat_obj}, {abuse} ne hadd kar di"),
    ("o64", "threat", "agli baar aisa bola toh {threat_you}, {abuse}"),
    ("o65", "threat", "{roleP} ko {threat_obj}, tabhi sudhrenge {abuseN}"),
    ("o66", "threat", "{abuse}, tera address mil gaya hai, {threat_you}"),
    ("o67", "threat", "aise {abuseP} ko toh seedha {threat_obj}"),
    ("o68", "threat", "{you_sg} {abuse} hai, {threat_you} samjha"),
    ("o69", "threat", "{party} wale {abuseP} ko {threat_obj}"),
    ("o70", "threat", "is {abuse} ka boycott nahi, seedha {threat_obj}"),
]

CAG_T = [
    # --- sarcasm / irony ---
    ("c01", "sarcasm", "{wah}, {role} ne {achievement} {iron_emo}"),
    ("c02", "sarcasm", "{wah}! {mock_title} {iron_emo}"),
    ("c03", "sarcasm", "kya logic hai bhai, {mock_title} {iron_emo}"),
    ("c04", "sarcasm", "{role} ne {achievement}, {mock_title} {iron_emo}"),
    ("c05", "sarcasm", "achhe din aa gaye, {thing} ab sapne mein milega {iron_emo}"),
    ("c06", "sarcasm", "haan haan, {role} toh bahut imaandaar hai, bas {achievement} {iron_emo}"),
    ("c07", "sarcasm", "itna talent kahan se laate ho, {achievement} {iron_emo}"),
    ("c08", "sarcasm", "congratulations, {role} ne {time} {achievement} {iron_emo}"),
    ("c09", "sarcasm", "{party} ka vikas dekho, {thing} ab sirf poster pe hai {iron_emo}"),
    ("c10", "sarcasm", "kya {topic} tha yaar, neend bahut achhi aayi {iron_emo}"),
    ("c11", "sarcasm", "is {topic} ke liye toh paise wapas maangne chahiye, kya masterpiece hai {iron_emo}"),
    ("c12", "sarcasm", "{wah}, {party} ne {thing} ka wada phir se kar diya, {time} toh pakka milega {iron_emo}"),
    ("c13", "sarcasm", "tere jaise logon ki wajah se hi desh aage badh raha hai {iron_emo}"),
    ("c14", "sarcasm", "{role} ki English sun ke Shakespeare bhi ro diya hoga {iron_emo}"),
    ("c15", "sarcasm", "bhai {role} ka gyaan dekh ke Google bhi sharma jaaye {iron_emo}"),
    ("c16", "sarcasm", "petrol {time} phir mehenga, chalo cycle chalayenge, fitness bhi hogi {iron_emo}"),
    ("c17", "sarcasm", "{topic} itna original tha ki 5 movies ki yaad aa gayi {iron_emo}"),
    ("c18", "sarcasm", "{wah}, {roleP} ne phir se desh bacha liya {iron_emo}"),
    ("c19", "sarcasm", "{role} {time_fut} bhi kuch nahi karega, par tweet zaroor karega {iron_emo}"),
    ("c20", "sarcasm", "padhe likhe {roleP} ki baatein sun ke lagta hai degree WhatsApp university se li hai {iron_emo}"),
    ("c21", "sarcasm", "ye {topic} dekh ke mera IQ 20 point badh gaya {iron_emo}"),
    ("c22", "sarcasm", "kya baat hai, {role} ko sab pata hai, bas kaam nahi aata {iron_emo}"),
    ("c23", "sarcasm", "{party} ki sarkar mein {thing} itna achha hai ki log helicopter se jaate hain {iron_emo}"),
    ("c24", "sarcasm", "bahut mehnat ki {role} ne, poore 5 minute kaam kiya {iron_emo}"),
    ("c25", "sarcasm", "{you} toh genius ho, Einstein bhi tumse tuition leta {iron_emo}"),
    # --- rhetorical questions ---
    ("c26", "rhetorical", "{role} se ek hi sawaal, {rhet_q}?"),
    ("c27", "rhetorical", "{party} wale batayenge {rhet_q}?"),
    ("c28", "rhetorical", "{rhet_q}? ya sirf bhashan hi denge {iron_emo}"),
    ("c29", "rhetorical", "{roleP} ko dekh ke yahi sawaal aata hai, {rhet_q}"),
    ("c30", "rhetorical", "{time} {thing} ka wada kiya tha, {rhet_q}?"),
    ("c31", "rhetorical", "jo {topic} pe itna bol rahe hain, {rhet_q}?"),
    ("c32", "rhetorical", "kya {role} ne kabhi socha bhi hai, {rhet_q}??"),
    ("c33", "rhetorical", "{you} hi bata do, {rhet_q}"),
    ("c34", "rhetorical", "itne saal ho gaye, {rhet_q}? jawab do"),
    # --- mockery / ridicule (no explicit slur) ---
    ("c35", "mockery", "{role} ka {topic} dekh ke hasi bhi aati hai aur taras bhi {iron_emo}"),
    ("c36", "mockery", "bhai ye {role} comedy show mein jaaye, wahan zyada chalega {iron_emo}"),
    ("c37", "mockery", "{role} ki baatein sun ke lagta hai circus khul gaya {iron_emo}"),
    ("c38", "mockery", "itna overacting toh daily soap mein bhi nahi hoti {iron_emo}"),
    ("c39", "mockery", "{roleP} ka bas chale toh suraj ko bhi apna bata dein {iron_emo}"),
    ("c40", "mockery", "{role} ne {topic} kiya ya mazaak, samajh nahi aaya {iron_emo}"),
    ("c41", "mockery", "jitni lambi {role} ki speech hai, utna chhota kaam {iron_emo}"),
    ("c42", "mockery", "ye {topic} dekh ke lagta hai bana ne wale ne kasam khayi thi kuch achha nahi karenge {iron_emo}"),
    ("c43", "mockery", "{role} ko {topic} ka itna gyaan hai jitna mujhe rocket science ka {iron_emo}"),
    ("c44", "mockery", "bhai ye {role} sirf camera ke saamne hi sher hai {iron_emo}"),
    ("c45", "mockery", "{you} jaise experts ki wajah se hi WhatsApp forward chalte hain {iron_emo}"),
    ("c46", "mockery", "{role} itna confident hai jaise exam mein copy karke topper bana ho {iron_emo}"),
    # --- veiled threats ---
    ("c47", "veiled_threat", "{role}, {veiled}"),
    ("c48", "veiled_threat", "{you} {veiled}"),
    ("c49", "veiled_threat", "{roleP} ko bata do, {veiled}"),
    ("c50", "veiled_threat", "zyada {topic} pe gyaan mat do, {veiled}"),
    ("c51", "veiled_threat", "{party} wale sun lo, {veiled}"),
    ("c52", "veiled_threat", "theek hai, bolte raho, {veiled}"),
    # --- dog-whistles / insinuation about groups ---
    ("c53", "dogwhistle", "{grp} log aur {topic}? {dogwhistle} {iron_emo}"),
    ("c54", "dogwhistle", "{place} mein {grp} aabadi badh rahi hai, {dogwhistle}"),
    ("c55", "dogwhistle", "jab bhi kuch hota hai {grp} hi kyun? {dogwhistle}"),
    ("c56", "dogwhistle", "{grp} aur desh bhakti? {dogwhistle} {iron_emo}"),
    ("c57", "dogwhistle", "naam dekh ke hi samajh gaya tha main, {dogwhistle}"),
    ("c58", "dogwhistle", "{grp} hai na, toh aur kya umeed karoge {iron_emo}"),
    ("c59", "dogwhistle", "{grp} ko naukri mil gayi, ab {thing} ka kya hoga {iron_emo}"),
    # --- passive aggressive ---
    ("c60", "passive", "{passive} {iron_emo}"),
    ("c61", "passive", "{role} ki tarah sochne wale bhi hain duniya mein, {passive}"),
    ("c62", "passive", "{you} se behas karna bekaar hai, {passive}"),
    ("c63", "passive", "{topic} pe tumhara opinion? {passive} {iron_emo}"),
    ("c64", "passive", "koi baat nahi, {passive}"),
    ("c65", "passive", "{role} ko kuch kehna hi bekaar hai, {passive}"),
    # --- covert insult (no explicit abuse) ---
    ("c66", "covert_insult", "{role} ka dimaag ghutne mein hai shayad {iron_emo}"),
    ("c67", "covert_insult", "{you} jaise logon ko vote dene ka haq hi nahi hona chahiye"),
    ("c68", "covert_insult", "{role} ko pehle school bhejo, phir {topic} pe bolne do"),
    ("c69", "covert_insult", "apni aukat dekh ke baat kar, {role} kahin ka {iron_emo}"),
    ("c70", "covert_insult", "{roleP} ne sharam bech ke kha li hai kya"),
    ("c71", "covert_insult", "aise logon ko dekh ke lagta hai evolution ulta chal raha hai {iron_emo}"),
    ("c72", "covert_insult", "{you} na, bas rehne do, tumse na ho payega {iron_emo}"),
    ("c73", "covert_insult", "{role} ki soch utni hi chhoti hai jitna uska {topic} {iron_emo}"),
    ("c74", "covert_insult", "jinko {topic} samajh nahi aata woh bhi review de rahe hain {iron_emo}"),
    ("c75", "covert_insult", "bhagwan {role} ko thodi akal de, bas yahi dua hai {iron_emo}"),
]

NAG_T = [
    # --- praise / appreciation ---
    ("n01", "praise", "{topic} {praise_adj} tha, maza aa gaya {emo_nag}"),
    ("n02", "praise", "bhai aapka {topic} {praise_adj} hai, keep it up {emo_nag}"),
    ("n03", "praise", "{praise_adj} kaam kiya hai team ne, proud of you {emo_nag}"),
    ("n04", "praise", "{player} ne aaj {praise_adj} khela, kya {sport} tha {emo_nag}"),
    ("n05", "praise", "aapki mehnat dikh rahi hai, {topic} ekdum {praise_adj} {emo_nag}"),
    ("n06", "praise", "itna {praise_adj} {topic} bahut dino baad dekha {emo_nag}"),
    ("n07", "praise", "aap jaise log hi inspiration ho, {praise_adj} {emo_nag}"),
    ("n08", "praise", "{place} ka {food} sach mein {praise_adj} hai {emo_nag}"),
    ("n09", "praise", "aapki awaaz bahut sukoon deti hai, {praise_adj} {emo_nag}"),
    ("n10", "praise", "{role} ne {time} achha kaam kiya, credit dena chahiye {emo_nag}"),
    ("n11", "praise", "subscribe kar diya, {topic} {praise_adj} laga {emo_nag}"),
    ("n12", "praise", "mummy ne aaj {food} banaya, {praise_adj} bana {emo_nag}"),
    # --- gratitude / greetings / wishes ---
    ("n13", "greeting", "{greet} sabko, {time} ka {topic} zaroor dekhna {emo_nag}"),
    ("n14", "gratitude", "{thanks} {topic} share karne ke liye {emo_nag}"),
    ("n15", "gratitude", "{thanks}, aapki wajah se mera doubt clear ho gaya {emo_nag}"),
    ("n16", "wish", "{wish} bhai, bhagwan aapko khush rakhe {emo_nag}"),
    ("n17", "wish", "Aap sabko {festival} ki dher saari shubhkamnayein {emo_nag}"),
    ("n18", "wish", "{festival} mubarak ho sabko, khushiyan baanto {emo_nag}"),
    ("n19", "wish", "{wish}, aage bhi aise hi tarakki karo {emo_nag}"),
    ("n20", "greeting", "{greet}, {place} se dekh raha hoon, bahut achha laga {emo_nag}"),
    # --- neutral info / questions / requests ---
    ("n21", "neutral", "{neutral_info}"),
    ("n22", "question", "bhai {topic} kab release hoga? wait kar rahe hain"),
    ("n23", "question", "kya koi bata sakta hai {place} mein achha {food} kahan milega?"),
    ("n24", "request", "please {request} {emo_nag}"),
    ("n25", "request", "bhaiya {request}, bahut help hogi"),
    ("n26", "question", "{topic} ka link milega kya kisi ke paas?"),
    ("n27", "neutral", "maine {time} {topic} dekha, theek tha, average laga"),
    ("n28", "neutral", "{place} jaa raha hoon {festival} pe, family ke saath"),
    ("n29", "question", "{player} ka agla match kab hai, koi bata do"),
    ("n30", "neutral", "aaj office mein kaam zyada tha, ab ghar jaake {food} khaunga"),
    ("n31", "neutral", "{topic} ke baare mein suna tha, aaj dekhunga"),
    ("n32", "question", "is {topic} ka background music kaunsa hai?"),
    # --- polite opinion / disagreement ---
    ("n33", "opinion", "{party} ki is policy pe {polite_disagree}"),
    ("n34", "opinion", "bhai {polite_disagree}, par aapka video informative tha"),
    ("n35", "opinion", "{topic} theek tha, {polite_disagree}"),
    ("n36", "opinion", "mere hisaab se {thing} pe aur kaam hona chahiye, sab mil ke karein toh ho jayega"),
    ("n37", "opinion", "criticism zaroori hai democracy mein, par izzat se baat honi chahiye"),
    ("n38", "opinion", "har party mein achhe aur bure log hote hain, vote soch samajh ke do"),
    ("n39", "opinion", "{role} se sawaal poochna sahi hai, bas bhasha decent rakho sab"),
    # --- inclusive / identity hard negatives (fairness) ---
    ("n40", "identity_positive", "mere {grp} dost ne {festival} pe ghar bulaya, bahut maza aaya {emo_nag}"),
    ("n41", "identity_positive", "{grpP} ke saath kaam karke bahut kuch seekha {emo_nag}"),
    ("n42", "identity_positive", "{place} mein {grpP} ne milke langar lagaya, bahut achha laga {emo_nag}"),
    ("n43", "identity_positive", "hamari society mein {grp} aur {grp} parivar saath mein {festival} manate hain {emo_nag}"),
    ("n44", "identity_positive", "{grpP} ke liye ye scholarship scheme achhi pehal hai"),
    ("n45", "identity_neutral", "{grp} community ka {festival} {time} hai, {place} mein bahut raunak hogi"),
    ("n46", "identity_positive", "{grp} khaana bahut tasty hota hai, {food} toh {praise_adj} {emo_nag}"),
    ("n47", "identity_neutral", "is survey mein {grpP} se bhi feedback liya gaya"),
    ("n48", "identity_positive", "dharm koi bhi ho, insaaniyat sabse upar hai {emo_nag}"),
    ("n49", "identity_positive", "{grpP} ki wajah se hi hamari team itni strong hai {emo_nag}"),
    ("n50", "identity_neutral", "{grp} bhasha seekh raha hoon, koi achhi app batao"),
    ("n51", "identity_positive", "hum sab ek hain, {grp} ho ya {grp}, Bharat sabka hai {emo_nag}"),
    ("n52", "identity_positive", "{grpP} ko bhi barabar mauka milna chahiye, ye achha step hai"),
    ("n53", "identity_neutral", "mere roommate {grp} hain, unse {food} banana seekha"),
    # --- casual slang but harmless (hard negatives) ---
    ("n54", "hard_negative", "{hard_neg_word} {emo_nag}"),
    ("n55", "hard_negative", "bhai kya bawaal {topic} hai yaar, faadu {emo_nag}"),
    ("n56", "hard_negative", "pagal ho gaya hoon main is {topic} ke liye, itna achha laga {emo_nag}"),
    ("n57", "hard_negative", "abe yaar kya mast {topic} tha, dil khush ho gaya {emo_nag}"),
    ("n58", "hard_negative", "{player} ne bowler ki dhulai kar di, kya {sport} maara {emo_nag}"),
    ("n59", "hard_negative", "is {food} ne toh jaan le li, itna tasty tha {emo_nag}"),
    ("n60", "hard_negative", "oye hoye kya killer {topic} hai {emo_nag}"),
    # --- daily life / support ---
    ("n61", "support", "tension mat lo bhai, sab theek ho jayega {emo_nag}"),
    ("n62", "support", "aap jaldi theek ho jao, dua hai {emo_nag}"),
    ("n63", "support", "mehnat karte raho, result zaroor aayega {emo_nag}"),
    ("n64", "support", "koi baat nahi, agli baar aur achha karenge {emo_nag}"),
    ("n65", "daily", "aaj {place} mein mausam bahut suhana hai {emo_nag}"),
    ("n66", "daily", "subah subah {food} aur chai, din ban gaya {emo_nag}"),
    ("n67", "daily", "{time} gym gaya, thak gaya par achha laga"),
    ("n68", "daily", "dosto ke saath {place} trip plan kar rahe hain {emo_nag}"),
    ("n69", "support", "jawanon ko salaam, unki wajah se hum safe hain {emo_nag}"),
    ("n70", "support", "{place} ke flood victims ke liye donate karo, link bio mein hai {emo_nag}"),
]

TEMPLATES = {"OAG": OAG_T, "CAG": CAG_T, "NAG": NAG_T}

# =============================================================================
# Batch 2 additions (new slot names only, so batch 1 stays reproducible)
# =============================================================================
L["role2"] = [
    "ye LinkedIn guru", "ye motivational speaker", "ye crypto bro", "ye star kid", "ye Bigg Boss contestant",
    "ye roast comedian", "ye fitness influencer", "ye stock market expert", "ye UPSC teacher", "ye news debater",
    "ye relationship coach", "ye food vlogger", "ye tech reviewer", "ye gamer", "ye HR", "ye senior",
    "ye padosi", "ye mama ji", "ye society secretary", "ye cricket expert", "ye astrologer", "ye baba",
    "ye prank youtuber", "ye reel star", "ye coaching wala sir", "ye nepo kid", "ye page admin", "ye fan",
]
L["topic2"] = [
    "UPSC prep", "JEE coaching", "startup pitch", "crypto investment", "Bigg Boss episode", "IPL team",
    "relationship advice", "fitness reel", "stock tip", "Instagram filter", "OTT series", "college fest",
    "hostel ka khana", "office meeting", "work from home", "salary hike", "LinkedIn post", "motivational speech",
    "gaming setup", "podcast clip", "shaadi ka video", "dhaba review", "mobile review", "car modification",
    "comedy special", "roast video", "prank video", "astrology prediction", "result analysis", "trading course",
]
L["backhand"] = [
    "itna achha bolte ho ki neend aa jaaye", "aapki English sun ke Google Translate bhi sharma jaaye",
    "aap toh bade samajhdar ho, bas dikhte nahi", "kya confidence hai, bina kuch jaane itna bolna har kisi ke bas ki baat nahi",
    "acting mein sudhaar hai, pehle se kam bura hai", "kam se kam koshish toh ki, natija chahe jo ho",
    "aapke jaise log na hon toh hasne ka mauka kahan mile", "itna original idea, bas 10 saal late aaya",
    "tumhari mehnat dikhti hai, kaam nahi", "tum bahut unique ho, aisa bakwaas koi aur nahi soch sakta",
]
L["fake_concern"] = [
    "bhai sab theek hai na ghar pe? aaj kal bahut ajeeb baatein kar rahe ho", "doctor ko dikha lo ek baar, dimaag ka",
    "aaram karo thoda, lagta hai stress dimaag pe chadh gaya hai", "kisi ne zabardasti toh nahi likhwaya ye sab?",
    "itna gussa sehat ke liye theek nahi, BP check karwa lo", "neend poori kiya karo, phir aisi baatein nahi niklengi",
    "chinta mat karo, sabko pata hai tumhari koi galti nahi, bas akal thodi kam hai",
]
L["compare"] = [
    "isse achha toh mera 5 saal ka bhatija bana leta", "isse zyada logic toh WhatsApp forward mein hota hai",
    "isse achhi acting toh gali ke bachche kar lete hain", "isse tez toh sarkari file chalti hai",
    "isse zyada sach toh horoscope mein hota hai", "isse achha analysis toh chai wale bhaiya kar dete hain",
    "isse zyada mazboot toh meri purani chappal hai", "isse behtar toh Doordarshan ke zamane ke ads the",
]
L["condescend"] = [
    "beta, tumse na ho payega", "chalo koi baat nahi, sabka dimaag ek jaisa nahi hota",
    "bade log jab baat kar rahe hon toh beech mein nahi bolte", "pehle padhai poori kar lo, phir gyaan dena",
    "tum abhi bachche ho, samajh aa jayega ek din", "ye tumhare level ki baat nahi hai, rehne do",
    "jinko ABCD nahi aati woh bhi expert ban gaye", "aap rehne do, aapse na ho payega",
]
L["excuse"] = [
    "pichhli sarkar ki galti hai", "Nehru ki galti hai", "mausam kharab tha", "pitch hi aisi thi",
    "network issue tha", "algorithm ne dabaa diya", "audience hi samajh nahi paayi", "sab haters ki saazish hai",
]
L["comment_cta"] = ["unsubscribe kar diya", "report kar diya", "block maaro isko", "dislike thoko sab", "channel band karwao"]
L["body"] = ["mote", "kaali", "takle", "chhote kad ke", "naate", "bhains jaisi", "haddi ke dhaanche", "chashmish", "dant nikle"]

CAG_T2 = [
    ("c76", "backhanded", "{role2}, {backhand} {iron_emo}"),
    ("c77", "backhanded", "{backhand}, {role2} ji {iron_emo}"),
    ("c78", "backhanded", "{topic2} dekh ke laga, {backhand} {iron_emo}"),
    ("c79", "fake_concern", "{role2} ko dekh ke chinta hoti hai, {fake_concern} {iron_emo}"),
    ("c80", "fake_concern", "{you} {fake_concern}"),
    ("c81", "comparison", "{topic2}? {compare} {iron_emo}"),
    ("c82", "comparison", "{role2} ka {topic2}... {compare} {iron_emo}"),
    ("c83", "comparison", "sach bolun toh {compare}, {role2} {iron_emo}"),
    ("c84", "condescending", "{role2}, {condescend} {iron_emo}"),
    ("c85", "condescending", "{condescend}, {topic2} tumhare bas ka nahi {iron_emo}"),
    ("c86", "condescending", "{you} ko {topic2} samjhana bhains ke aage been bajana hai {iron_emo}"),
    ("c87", "sarcasm", "haar ke bhi jeet gaye, kyunki {excuse} {iron_emo}"),
    ("c88", "sarcasm", "{party} fail ho gayi? arre nahi, {excuse} {iron_emo}"),
    ("c89", "sarcasm", "{player} 0 pe out? koi baat nahi, {excuse} {iron_emo}"),
    ("c90", "sarcasm", "{role2} ka {topic2} flop? impossible, zaroor {excuse} {iron_emo}"),
    ("c91", "sarcasm", "wah {role2}, {topic2} ke liye seedha Nobel hi le lo {iron_emo}"),
    ("c92", "sarcasm", "{topic2} se itna kuch seekha, ab main bhi bewakoof ban sakta hoon {iron_emo}"),
    ("c93", "sarcasm", "1 lakh ka {topic2} course kiya, ab main bhi 'expert' hoon {iron_emo}"),
    ("c94", "sarcasm", "bhai {role2} toh itna busy hai ki kaam ke alawa sab kar leta hai {iron_emo}"),
    ("c95", "sarcasm", "kya baat hai, {role2} ne {time} bhi kuch naya nahi kiya, consistency ho toh aisi {iron_emo}"),
    ("c96", "mockery", "{role2} ki photo dekh ke filter bhi resign kar de {iron_emo}"),
    ("c97", "mockery", "{role2} ki baatein sun ke lagta hai syllabus WhatsApp se aaya hai {iron_emo}"),
    ("c98", "mockery", "{topic2} mein itne galti dhundhne baitho toh poora din nikal jaaye {iron_emo}"),
    ("c99", "mockery", "{role2} ka confidence aur talent dono alag alag shehar mein rehte hain {iron_emo}"),
    ("c100", "mockery", "jitni lambi {role2} ki bio hai, utna hi chhota uska kaam {iron_emo}"),
    ("c101", "rhetorical", "{role2} ko itna gyaan kahan se milta hai, Google bhi nahi jaanta {iron_emo}"),
    ("c102", "rhetorical", "kabhi khud ka {topic2} dekha hai ya bas dusron pe ungli uthaoge?"),
    ("c103", "rhetorical", "itne log {topic2} pe bol rahe hain, padha kisne hai?"),
    ("c104", "rhetorical", "{role2} se poochna tha, kabhi kuch khud se bhi kiya hai ya sirf copy paste?"),
    ("c105", "veiled_threat", "{role2}, comment section pe dhyan do, log tumhara pata bhi dhoondh lete hain"),
    ("c106", "veiled_threat", "{you} zyada bol rahe ho, {veiled}"),
    ("c107", "veiled_threat", "screenshot le liya hai, {veiled}"),
    ("c108", "dogwhistle", "{grp} hai toh {topic2} mein bhi quota chahiye hoga {iron_emo}"),
    ("c109", "dogwhistle", "{place} ke log aur {topic2}? samajh gaye na {iron_emo}"),
    ("c110", "dogwhistle", "naam sun ke hi pata chal gaya kis taraf ka hai, {dogwhistle}"),
    ("c111", "passive", "theek hai {role2}, aap hi sahi ho, hum toh bas comment karne aaye the {iron_emo}"),
    ("c112", "passive", "koi na, {topic2} sabke bas ki baat nahi hoti {iron_emo}"),
    ("c113", "covert_insult", "{role2} ke fans bhi utne hi samajhdar hain jitna woh khud {iron_emo}"),
    ("c114", "covert_insult", "{you} jaise logon ke liye hi 'mute' button bana hai {iron_emo}"),
    ("c115", "covert_insult", "{role2} ko dekh ke pata chalta hai ki degree aur akal ka koi lena dena nahi {iron_emo}"),
]

OAG_T2 = [
    ("o71", "profanity", "{comment_cta}, {role2} {abuse} hai pura"),
    ("o72", "profanity", "{role2} {abuse} ka {topic2} dekh ke dimaag kharab ho gaya, {family} {family_end}"),
    ("o73", "profanity", "abe {abuse} {role2}, tera {topic2} {insult_adj} hai"),
    ("o74", "profanity", "{role2} ke fans sab {abuseN} hain, {comment_cta}"),
    ("o75", "profanity", "is {abuse} ne {topic2} ke naam pe paise loote, {abuse} saala"),
    ("o76", "body_shaming", "abe {body} {abuse}, pehle apni shakal dekh"),
    ("o77", "body_shaming", "{body} {slur_gender}, camera pe aane ki aukaat nahi teri {abuse}"),
    ("o78", "body_shaming", "{role2} {body} {abuse} hai, isko dekh ke ulti aati hai"),
    ("o79", "gender", "ladki hai toh chup reh {slur_gender}, {topic2} tere bas ka nahi"),
    ("o80", "gender", "is {slur_gender} ko {topic2} pe bolne kisne diya, {abuse}"),
    ("o81", "religion", "{slur_religion} log {topic2} mein bhi gandagi failate hain, {expel}"),
    ("o82", "religion", "{role2} {slur_religion} hai saala, {threat_obj}"),
    ("o83", "caste", "{role2} {slur_caste} hai, isliye itna {abuse} hai"),
    ("o84", "caste", "{slur_caste} {abuseN} ko {topic2} mein ghusne kisne diya"),
    ("o85", "region", "{slur_region} {role2}, {abuse} wapas ja apne gaon"),
    ("o86", "race", "{slur_race} {role2}, rang dekh apna {abuse}"),
    ("o87", "threat", "tera IP address nikaal liya hai {abuse}, {threat_you}"),
    ("o88", "threat", "{role2} ko {threat_obj}, {abuse} ne sabka dimaag kharab kar diya"),
    ("o89", "threat", "comment delete kar {abuse}, warna {threat_you}"),
    ("o90", "political", "{pol_slur} {abuse}, tere {role2} ko bhi {threat_obj}"),
]

TEMPLATES_BY_BATCH = {
    1: {"OAG": OAG_T, "CAG": CAG_T, "NAG": NAG_T},
    # Batch 2 draws from all templates, new ones weighted 3x for novelty.
    2: {"OAG": OAG_T + OAG_T2, "CAG": CAG_T + CAG_T2, "NAG": NAG_T},
}
NEW_IDS = {t[0] for t in OAG_T2 + CAG_T2}
OUTPUTS = {1: "hinglish_synthetic", 2: "hinglish_synthetic_2"}
DEFAULTS = {1: {"oag": 5000, "cag": 7000, "nag": 2000, "seed": 42},
            2: {"oag": 1000, "cag": 3000, "nag": 0, "seed": 4242}}

# Some CAG/NAG slots need the neutral-group + tail lexicons; OAG gets its own
# emoji tail. Sub-type weights keep identity-hate and threats well represented.
OAG_WEIGHTS = {"profanity": 1.0, "political": 1.0, "religion": 1.4, "caste": 1.4, "region": 1.3,
               "race": 1.2, "gender": 1.2, "disability": 1.0, "threat": 1.2}

# =============================================================================
# Surface noise
# =============================================================================
VARIANTS = {
    "hai": ["hai", "hai", "h", "he", "hy"], "hain": ["hain", "hai", "h", "hn"], "nahi": ["nahi", "nhi", "nai", "nahin", "ni"],
    "kya": ["kya", "kia", "kyaa", "kya"], "bahut": ["bahut", "bohot", "bht", "bahot", "bhot"], "yaar": ["yaar", "yr", "yar", "yaar"],
    "bhai": ["bhai", "bhai", "bhaii", "bro", "bhaiya", "bhau"], "kyun": ["kyun", "kyu", "kyon", "q"], "kar": ["kar", "kr"],
    "karo": ["karo", "kro"], "raha": ["raha", "rha"], "rahe": ["rahe", "rhe"], "rahi": ["rahi", "rhi"], "achha": ["achha", "accha", "acha"],
    "mein": ["mein", "me", "mai", "main"], "toh": ["toh", "to"], "sab": ["sab", "sb"], "kuch": ["kuch", "kuchh", "kch"],
    "please": ["please", "plz", "pls"], "aur": ["aur", "or", "aur"], "bhi": ["bhi", "bi", "b"], "kaise": ["kaise", "kese", "kaise"],
    "saala": ["saala", "sala"], "saale": ["saale", "sale", "saley"], "tera": ["tera", "tra"], "teri": ["teri", "tri"],
    "kahan": ["kahan", "kaha"], "ke": ["ke", "k"], "ki": ["ki", "ki"], "pe": ["pe", "par"], "sharam": ["sharam", "sharm"],
    "zyada": ["zyada", "jyada", "jada"], "bakwaas": ["bakwaas", "bakwas"], "dimaag": ["dimaag", "dimag"], "aukat": ["aukat", "aukaat", "okat"],
    "chutiya": ["chutiya", "chutiya", "chutia", "ch*tiya", "chu**ya"], "madarchod": ["madarchod", "madarchod", "mc", "maderchod", "madrchod"],
    "bhenchod": ["bhenchod", "bc", "behenchod", "bhnchod"], "bhosdike": ["bhosdike", "bsdk", "bhosdk"],
    "kutte": ["kutte", "kuttey", "kutey"], "gaandu": ["gaandu", "gandu"], "harami": ["harami", "haraami"],
}
_DEVA = {
    "hai": "है", "nahi": "नहीं", "kya": "क्या", "bahut": "बहुत", "aur": "और", "ye": "ये", "tum": "तुम", "tu": "तू",
    "desh": "देश", "log": "लोग", "sab": "सब", "ko": "को", "ka": "का", "ki": "की", "ke": "के", "se": "से", "mein": "में",
    "bhai": "भाई", "yaar": "यार", "sarkar": "सरकार", "achha": "अच्छा", "kaam": "काम", "baat": "बात", "kar": "कर",
    "diya": "दिया", "gaya": "गया", "hain": "हैं", "toh": "तो", "bhi": "भी", "saala": "साला", "sharam": "शर्म", "janta": "जनता",
    "neta": "नेता", "dekho": "देखो", "wah": "वाह", "maza": "मज़ा", "aaya": "आया", "dhanyavaad": "धन्यवाद", "ji": "जी",
}
_WORD_RE = re.compile(r"[A-Za-z*]+|[^A-Za-z*]+")
_ELONG = re.compile(r"([aeiou])(?=[^aeiou]*$)")


def _elongate(word: str, rng: random.Random) -> str:
    m = list(_ELONG.finditer(word))
    if not m or len(word) < 4:
        return word
    i = m[-1].start()
    return word[: i + 1] + word[i] * rng.randint(1, 3) + word[i + 1:]


def add_noise(text: str, label: str, rng: random.Random) -> str:
    parts = _WORD_RE.findall(text)
    deva = rng.random() < 0.07
    out = []
    for p in parts:
        low = p.lower()
        if p[0].isalpha():
            if low in VARIANTS and rng.random() < 0.45:
                p = rng.choice(VARIANTS[low])
            if deva and low in _DEVA and rng.random() < 0.7:
                p = _DEVA[low]
            elif rng.random() < (0.05 if label != "NAG" else 0.02):
                p = _elongate(p, rng)
        out.append(p)
    t = "".join(out)

    t = rng.choice(L["filler"]) + t if rng.random() < 0.35 else t
    if label == "OAG" and rng.random() < 0.10:
        t = t.upper()
    elif rng.random() < 0.04:
        t = t.upper()
    elif rng.random() < 0.55:
        t = t[0].upper() + t[1:]
    else:
        t = t[0].lower() + t[1:]

    if not re.search(r"[!?.\U0001F300-\U0001FAFF☀-➿]$", t):
        ends = L["end"] if label != "NAG" else [e for e in L["end"] if "?" not in e]
        t += rng.choice(ends)
    if label == "OAG" and rng.random() < 0.35:
        t += " " + rng.choice(L["emo_oag"])
    return re.sub(r"\s+", " ", t).strip()


# =============================================================================
_SLOT_RE = re.compile(r"\{(\w+)\}")


_POSTPOS_RE = re.compile(r"\s+(ko|ne|ki|ka|ke|se|pe|par|mein|jaise)\b")
_YOU_OBL = {"tu": "tujh", "abe tu": "abe tujh", "tu bhi": "tujh", "saale tu": "saale tujh", "oye tu": "oye tujh",
            "sun be tu": "tujh", "tum log": "tum logon", "tujh jaisa banda": "tujh jaise bande"}


def oblique(slot: str, val: str) -> str:
    """Inflect a noun phrase for a following postposition: "ye neta" + ko ->
    "is neta ko", "ye media wale" + ne -> "in media walon ne"."""
    if slot in ("role", "role2"):
        val = re.sub(r"^ye ", "is ", val)
        return re.sub(r" wala$", " wale", val)
    if slot == "roleP":
        val = re.sub(r"^ye ", "in ", val)
        return re.sub(r" (log|wale)$", lambda m: " logon" if m.group(1) == "log" else " walon", val)
    if slot == "grpP":
        ends = {"log": " logon", "bhai": " bhaiyon", "dost": " doston"}
        return re.sub(r" (log|bhai|dost)$", lambda m: ends[m.group(1)], val)
    if slot in ("you", "you_sg"):
        return _YOU_OBL.get(val, val)
    return val


def fill(template: str, rng: random.Random) -> str:
    def sub(m):
        slot = m.group(1)
        val = rng.choice(L[slot])
        if "{" in val:  # nested slots
            val = _SLOT_RE.sub(sub, val)
        if _POSTPOS_RE.match(template, m.end()):
            val = oblique(slot, val)
        return val
    return _SLOT_RE.sub(sub, template)


def norm_key(text: str) -> str:
    t = re.sub(r"@\w+", "", str(text).lower())
    t = re.sub(r"[^\wऀ-ॿ]+", "", t)
    return hashlib.sha1(t.encode("utf-8")).hexdigest()


def _existing_keys(batch: int = 1) -> set:
    keys = set()
    files = ["agr_hi_train.csv", "agr_hi_dev.csv", "hinglish_external.csv"]
    if batch >= 2:
        files += ["hinglish_external_2.csv"] + [OUTPUTS[b] + ".csv" for b in OUTPUTS if b < batch]
    for f in files:
        p = os.path.join(OUT_DIR, f)
        if os.path.exists(p):
            keys |= set(pd.read_csv(p, header=None, names=["id", "text", "label"]).text.map(norm_key))
    for f in ("data/fairness/fairness_cases.csv", "data/robustness/robustness_cases.csv"):
        p = os.path.join(ROOT, f)
        if os.path.exists(p):
            keys |= {norm_key(t) for t in pd.read_csv(p).select_dtypes("object").stack()}
    return keys


def generate(counts: dict, seed: int = 42, batch: int = 1) -> pd.DataFrame:
    rng = random.Random(seed)
    seen = _existing_keys(batch)
    prefix = "synth" if batch == 1 else f"synth{batch}"
    rows = []
    for label, n in counts.items():
        if n <= 0:
            continue
        temps = TEMPLATES_BY_BATCH[batch][label]
        weights = [(OAG_WEIGHTS.get(st, 1.0) if label == "OAG" else 1.0) * (3.0 if tid in NEW_IDS else 1.0)
                   for tid, st, _ in temps]
        made, attempts = 0, 0
        while made < n:
            attempts += 1
            if attempts > n * 60:
                raise RuntimeError(f"{label}: only {made}/{n} unique sentences after {attempts} attempts; "
                                   "add templates/lexicon entries or lower the count")
            tid, subtype, tmpl = rng.choices(temps, weights=weights)[0]
            text = add_noise(fill(tmpl, rng).replace(" ,", ",").strip(), label, rng)
            key = norm_key(text)
            if key in seen or len(text) < 8:
                continue
            seen.add(key)
            made += 1
            rows.append((f"{prefix}_{label.lower()}_{made:05d}", text, label, subtype, tid))
    df = pd.DataFrame(rows, columns=["id", "text", "label", "subtype", "template_id"])
    return df.sample(frac=1.0, random_state=seed).reset_index(drop=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--batch", type=int, choices=sorted(OUTPUTS), default=1,
                    help="1 -> hinglish_synthetic.csv, 2 -> hinglish_synthetic_2.csv (new templates, CAG/OAG only)")
    ap.add_argument("--oag", type=int)
    ap.add_argument("--cag", type=int)
    ap.add_argument("--nag", type=int)
    ap.add_argument("--seed", type=int)
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    d = DEFAULTS[args.batch]
    counts = {"OAG": d["oag"] if args.oag is None else args.oag,
              "CAG": d["cag"] if args.cag is None else args.cag,
              "NAG": d["nag"] if args.nag is None else args.nag}
    seed = d["seed"] if args.seed is None else args.seed

    # The 20k cap applies to all synthetic batches together.
    others = 0
    for b, name in OUTPUTS.items():
        p = os.path.join(OUT_DIR, name + ".csv")
        if b != args.batch and os.path.exists(p):
            others += sum(1 for _ in open(p, encoding="utf-8"))
    if sum(counts.values()) + others > MAX_TOTAL:
        ap.error(f"synthetic rows across all batches capped at {MAX_TOTAL} ({others} already in other batches)")
    df = generate(counts, seed=seed, batch=args.batch)

    out = OUTPUTS[args.batch]
    os.makedirs(OUT_DIR, exist_ok=True)
    df[["id", "text", "label"]].to_csv(os.path.join(OUT_DIR, f"{out}.csv"),
                                       header=False, index=False, encoding="utf-8")
    df[["id", "label", "subtype", "template_id"]].to_csv(
        os.path.join(OUT_DIR, f"{out}_metadata.csv"), index=False, encoding="utf-8")
    print(f"wrote {len(df)} rows -> Datasets/{out}.csv")
    print(df.groupby(["label", "subtype"]).size().to_string())


if __name__ == "__main__":
    main()
