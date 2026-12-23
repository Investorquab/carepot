import { useSyncExternalStore } from "react";

/**
 * What the parent's screens say (home, Pay and Emergency) in English, Nigerian
 * Pidgin and Yoruba, plus a bigger-text switch. Both are kept on this device only.
 * The Pidgin and Yoruba were written by the Carepot team and still need a
 * native speaker's review.
 */
export type Lang = "en" | "pcm" | "yo";
export const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "pcm", label: "Pidgin" },
  { id: "yo", label: "Yorùbá" },
];

/** Each in English, Pidgin and Yoruba. */
export const WORDS = {
  hello_spend: [
    "Hello {name}. You can spend today:",
    "{name}, how far. Wetin you fit spend today:",
    "Ẹ n lẹ́ o {name}. Iye tí ẹ lè ná lónìí:",
  ],
  left_month: [
    "{amount} left this month. Bigger bills go to {names} to approve.",
    "{amount} remain for this month. Big bill go reach {names} make dem approve am.",
    "{amount} ló kù fún oṣù yìí. Owó ńlá yóò lọ sọ́dọ̀ {names} fún ìfọwọ́sí.",
  ],
  or: ["or", "or", "tàbí"],
  and: ["and", "and", "àti"],
  pay_someone: ["Pay someone", "Pay person", "Sanwó fún ẹnìkan"],
  cash_out: ["Cash out to my bank (naira)", "Collect naira for my bank", "Gba náírà sí àkáǹtì báńkì mi"],
  emergency_now: [
    "Emergency: hospital now",
    "Emergency: hospital now now",
    "Pàjáwìrì: ilé ìwòsàn nísinsìnyí",
  ],
  waiting_children: [
    "Waiting for your children",
    "E dey wait for your pikin dem",
    "Ó ń dúró de àwọn ọmọ yín",
  ],
  to_for: [
    "To {payee} for {cat}. They have been asked to approve.",
    "For {payee}, for {cat}. We don tell dem make dem approve am.",
    "Sí {payee} fún {cat}. A ti ní kí wọ́n fọwọ́ sí i.",
  ],
  pay_again: ["Pay again", "Pay again", "Tún sanwó"],
  trusted: ["Trusted", "Family trust am", "Ẹbí gbẹ́kẹ̀lé e"],
  last_payments: ["Your last payments", "Your last payment dem", "Àwọn owó tí ẹ san kẹ́yìn"],
  no_payments: ["No payments yet.", "You never pay anything yet.", "Kò sí owó tí ẹ ti san síbẹ̀."],
  ledger: ["Ledger", "Account book", "Ìwé ìṣirò"],
  rules: ["Rules", "Rules", "Òfin"],
  ring_offer: [
    "Ring this phone when they answer",
    "Make dis phone ring when dem answer",
    "Jẹ́ kí fóònù yìí dún nígbà tí wọ́n bá dáhùn",
  ],
  ring_why: [
    "It tells you when your children have said yes or no, even with the app closed.",
    "E go tell you when your pikin dem say yes or no, even if the app close.",
    "Yóò sọ fún yín nígbà tí àwọn ọmọ yín bá ti dáhùn, bí áàpù náà tilẹ̀ wà ní títì.",
  ],
  ring_do: ["Ring this phone", "Make dis phone ring", "Jẹ́ kí fóònù yìí dún"],
  ring_on: [
    "This phone rings when they answer.",
    "Dis phone go ring when dem answer.",
    "Fóònù yìí yóò dún nígbà tí wọ́n bá dáhùn.",
  ],
  ring_stop: ["Stop", "Stop am", "Dá a dúró"],
  not_now: ["Not now", "No be now", "Kì í ṣe nísinsìnyí"],
  ringing_now: ["Ringing now: {names}.", "E dey ring now: {names}.", "Ó ń dún lọ́wọ́lọ́wọ́: {names}."],
  lostPhone: ["If my phone is lost", "If my phone lost", "Bí fóònù mi bá sọnù"],
  ready_offer: ["If you lose this phone", "If dis phone lost", "Bí fóònù yìí bá sọnù"],
  ready_why: [
    "{names} can put your next phone on this account, if you let them now. The money stays in the pot.",
    "{names} fit put your new phone for dis account, if you gree for dem now. The money go still dey the pot.",
    "{names} lè fi fóònù yín tuntun sí àkáǹtì yìí, bí ẹ bá gbà fún wọn nísinsìnyí. Owó ẹbí kò ní kúrò níbẹ̀.",
  ],
  ready_do: ["Let them", "Gree for dem", "Gbà fún wọn"],
  big_text: ["Bigger text", "Make writing big", "Ọ̀rọ̀ ńlá"],
  language: ["Language", "Language", "Èdè"],
  can_pay_up_to: [
    "You can pay up to {amount} today without asking. Above that, the family is asked first.",
    "You fit pay reach {amount} today without asking anybody. If e pass am, we go ask the family first.",
    "Ẹ lè san tó {amount} lónìí láì béèrè. Tí ó bá ju bẹ́ẹ̀ lọ, a ó kọ́kọ́ béèrè lọ́wọ́ ẹbí.",
  ],
  who: ["Who", "Who you wan pay", "Ta ni"],
  how_much: ["How much", "How much", "Èló ni"],
  what_for: ["What for", "Wetin e for", "Fún kí ni"],
  note_optional: ["Note (optional)", "Small note (if you like)", "Àkọsílẹ̀ (tí ẹ bá fẹ́)"],
  receipt_optional: [
    "Receipt photo (optional)",
    "Receipt picture (if you get am)",
    "Fọ́tò ìwé owó (tí ẹ bá ní)",
  ],
  take_photo: ["Take or choose a photo", "Snap or pick picture", "Ya fọ́tò tàbí yan ọ̀kan"],
  remove: ["Remove", "Comot am", "Yọ ọ́ kúrò"],
  pay_amount: ["Pay {amount}", "Pay {amount}", "San {amount}"],
  pay: ["Pay", "Pay", "Sanwó"],
  back: ["Back to the pot", "Go back", "Padà sẹ́yìn"],
  paid: ["Paid", "E don pay", "A ti san án"],
  paid_detail: ["{amount} went to {payee}.", "{amount} don reach {payee}.", "{amount} ti dé ọ̀dọ̀ {payee}."],
  sent_family: ["Sent to the family", "We don send am to the family", "A ti fi ránṣẹ́ sí ẹbí"],
  sent_family_detail: [
    "{why} {names} can approve it. It pays as soon as one does.",
    "{why} {names} fit approve am. Once one person approve, e go pay.",
    "{why} {names} lè fọwọ́ sí i. Yóò sanwó ní kété tí ẹnìkan bá fọwọ́ sí i.",
  ],
  sent_family_detail_n: [
    "{why} {names} can approve it. It pays when {n} of them have.",
    "{why} {names} fit approve am. Once {n} of dem approve, e go pay.",
    "{why} {names} lè fọwọ́ sí i. Yóò sanwó tí ẹni {n} bá ti fọwọ́ sí i.",
  ],
  ask_or_cancel: ["Remind them, or cancel it", "Remind dem, or cancel am", "Rán wọn létí, tàbí fagi lé e"],
  tell_whatsapp: ["Tell them on WhatsApp", "Tell dem for WhatsApp", "Sọ fún wọn lórí WhatsApp"],
  someone_else: ["Pay someone else", "Pay another person", "San fún ẹlòmíràn"],
  choose_known: ["Choose someone you know", "Pick person wey you sabi", "Yan ẹni tí ẹ mọ̀"],
  new_payee_waits: [
    "The first payment to someone new waits for the family, until the family votes to trust them.",
    "First payment to new person go wait for family, until family vote say dem trust am.",
    "Owó àkọ́kọ́ sí ẹni tuntun yóò dúró de ẹbí, títí ẹbí yóò fi dìbò pé àwọn gbẹ́kẹ̀ lé e.",
  ],
  will_pay: ["This goes through at once.", "E go pay sharp sharp.", "Yóò san lẹ́sẹ̀kẹsẹ̀."],
  will_wait: [
    "This will wait for the family. {why} {names} can say yes.",
    "Dis one go wait for family. {why} {names} fit say yes.",
    "Èyí yóò dúró de ẹbí. {why} {names} lè gbà á.",
  ],
  ask_amount: ["Ask the family for {amount}", "Ask family for {amount}", "Béèrè {amount} lọ́wọ́ ẹbí"],
  held_1: [
    "It's more than you can pay alone today.",
    "E pass wetin you fit pay alone today.",
    "Ó ju ohun tí ẹ lè san fúnra yín lónìí lọ.",
  ],
  held_2: [
    "It's more than you can pay alone this month.",
    "E pass wetin you fit pay alone this month.",
    "Ó ju ohun tí ẹ lè san fúnra yín lóṣù yìí lọ.",
  ],
  held_3: ["It pays a family member.", "Na family person e dey pay.", "Ẹnìkan nínú ẹbí ni ó ń san fún."],
  held_4: [
    "The family hasn't trusted this payee yet.",
    "Family never agree on this person yet.",
    "Ẹbí kò tíì fọkàn tán ẹni yìí.",
  ],
  held_5: [
    "It would dip into the emergency reserve.",
    "E go touch the emergency money.",
    "Yóò fọwọ́ kan owó pàjáwìrì.",
  ],
  note_eg: ["e.g. blood pressure drugs", "e.g. BP medicine", "bí àpẹẹrẹ: oògùn ẹ̀jẹ̀ ríru"],
  leaves_pot: [
    "{amount} in {code} leaves the pot",
    "{amount} for {code} go comot from the pot",
    "{amount} ní {code} yóò kúrò nínú owó ẹbí",
  ],
  receipt_why: [
    "Its fingerprint is saved with the payment, so it can't be swapped later. On this testnet demo, anyone with the pot's link can see it.",
    "We dey save the mark of the picture with the payment, so nobody fit change am later. For this test version, anybody wey get the pot link fit see am.",
    "A ó fi àmì àwòrán náà pamọ́ pẹ̀lú owó tí ẹ san, kí ẹnikẹ́ni má baà pààrọ̀ rẹ̀. Nínú ìdánwò yìí, ẹnikẹ́ni tó bá ní ìlínkì náà lè rí i.",
  ],

  // An emergency
  em_title: ["Emergency", "Emergency", "Pàjáwìrì"],
  em_why: [
    "For a hospital bill that can't wait. It may use the emergency reserve, and everyone sees it on the ledger.",
    "For hospital bill wey no fit wait. E fit use the emergency money, and everybody go see am for the account book.",
    "Fún owó ilé ìwòsàn tí kò lè dúró. Ó lè lo owó pàjáwìrì, gbogbo ẹbí yóò sì rí i nínú ìwé ìṣirò.",
  ],
  em_who: ["Who needs paying", "Who we go pay", "Ta ni a máa san fún"],
  em_other: ["Another hospital", "Another hospital", "Ilé ìwòsàn mìíràn"],
  em_what: ["What happened", "Wetin happen", "Kí ló ṣẹlẹ̀"],
  em_what_eg: [
    "e.g. Admission deposit, high blood pressure",
    "e.g. Admission deposit, high BP",
    "bí àpẹẹrẹ: owó ìgbàwọlé, ẹ̀jẹ̀ ríru",
  ],
  em_pot_has: ["The pot has {amount}.", "Na {amount} dey the pot.", "{amount} ló wà nínú owó ẹbí."],
  em_one_yes: [
    "One yes from {names} pays it at once.",
    "If {names} say yes, e go pay sharp sharp.",
    "Bí {names} bá gbà á, yóò san lẹ́sẹ̀kẹsẹ̀.",
  ],
  em_n_yes: [
    "It needs {n} approvals from {names}, because it's more than one yes may send this month.",
    "{n} people must say yes ({names}), because e pass wetin one yes fit send this month.",
    "Ẹni {n} gbọ́dọ̀ gbà á ({names}), nítorí ó ju ohun tí ẹnìkan ṣoṣo lè fọwọ́ sí lóṣù yìí lọ.",
  ],
  em_none_ring: [
    "Nobody's phone rings for this pot yet, so call them now.",
    "Nobody phone dey ring for this pot yet, so call dem now.",
    "Kò sí fóònù tí yóò dún fún ẹnikẹ́ni síbẹ̀, nítorí náà ẹ pè wọ́n nísinsìnyí.",
  ],
  em_silent: [
    "No phone rings for {names}, so call them.",
    "Phone no go ring for {names}, so call dem.",
    "Fóònù {names} kò ní dún, nítorí náà ẹ pè wọ́n.",
  ],
  em_unanswered: [
    "If nobody answers within {time}, anyone in the family can send it from the reserve. Until then, anyone can still say no.",
    "If nobody answer inside {time}, anybody for the family fit send am from the emergency money. Before then, anybody still fit say no.",
    "Bí kò bá sí ẹni tó dáhùn láàárín {time}, ẹnikẹ́ni nínú ẹbí lè fi ránṣẹ́ láti inú owó pàjáwìrì. Títí di ìgbà náà, ẹnikẹ́ni ṣì lè kọ̀.",
  ],
  em_untrusted: [
    "The family hasn't trusted them, so it always waits for an answer.",
    "Family never vote say dem trust am, so e must wait for answer.",
    "Ẹbí kò tíì fọkàn tán wọn, nítorí náà yóò dúró de ìdáhùn.",
  ],
  em_ask: [
    "Ask the family for {amount} now",
    "Ask family for {amount} now now",
    "Béèrè {amount} lọ́wọ́ ẹbí nísinsìnyí",
  ],
  em_ask_first: ["Ask the family now", "Ask family now now", "Béèrè lọ́wọ́ ẹbí nísinsìnyí"],
  em_sent: ["It's on the family's screens", "E don show for the family phone", "Ó ti dé orí fóònù ẹbí"],
  minute: ["1 minute", "1 minute", "ìṣẹ́jú kan"],
  minutes: ["{n} minutes", "{n} minutes", "ìṣẹ́jú {n}"],
  hour: ["1 hour", "1 hour", "wákàtí kan"],
  hours: ["{n} hours", "{n} hours", "wákàtí {n}"],
  day: ["1 day", "1 day", "ọjọ́ kan"],
  days: ["{n} days", "{n} days", "ọjọ́ {n}"],

  // The sheet that sends something and says how it went
  paying: ["Paying", "We dey pay am", "À ń san án"],
  raising: ["Raising the emergency", "We dey tell the family", "À ń sọ fún ẹbí"],
  confirm: [
    "Confirm with your fingerprint, face or phone PIN when your phone asks. Fees are covered.",
    "When your phone ask, confirm with your finger, your face or your phone PIN. You no go pay any charge.",
    "Nígbà tí fóònù bá béèrè, ẹ fi ìka, ojú tàbí PIN fóònù yín jẹ́rìí. Ẹ kò ní san owó kankan fún èyí.",
  ],
  see_stellar: ["See it on Stellar", "See am for Stellar", "Wò ó lórí Stellar"],
  not_sent: ["Not sent", "E no go", "Kò lọ"],
  done: ["Done", "Okay", "Ó dára"],
  close: ["Close", "Close am", "Pa á dé"],

  // Someone the pot hasn't paid before
  np_name: ["Their name", "Their name", "Orúkọ wọn"],
  np_paid_at: ["Where they are paid", "Where dem go collect am", "Ibi tí a ó ti san fún wọn"],
  np_account: ["Bank account", "Bank account", "Àkáǹtì báńkì"],
  np_stellar: ["Stellar address", "Stellar address", "Àdírẹ́sì Stellar"],
  np_bank: ["Bank", "Bank", "Báńkì"],
  np_choose_bank: ["Choose a bank", "Pick the bank", "Yan báńkì"],
  np_number: ["Account number", "Account number", "Nọ́ńbà àkáǹtì"],
  np_digits: ["10 digits", "10 numbers", "nọ́ńbà mẹ́wàá"],
  np_hint: [
    "They need no wallet and no app. The full number isn't kept: only the bank and the last four digits.",
    "Dem no need wallet or app. We no dey keep the full number, only the bank and the last four numbers.",
    "Wọn kò nílò wọ́lẹ́ẹ̀tì tàbí áàpù. A kì í tọ́jú gbogbo nọ́ńbà náà, àfi báńkì àti nọ́ńbà mẹ́rin tó kẹ́yìn.",
  ],
  np_ready: [
    "{where} has its own address on Stellar now, so the family can trust it by name. This is a test bank: the pot really pays it on testnet, but no naira reaches any account.",
    "{where} don get im own address for Stellar, so the family fit trust am by name. Na test bank be this: the pot go really pay am for testnet, but no naira go enter any account.",
    "{where} ti ní àdírẹ́sì tirẹ̀ lórí Stellar, kí ẹbí lè gbẹ́kẹ̀ lé e. Báńkì ìdánwò ni èyí: owó náà yóò lọ lórí testnet, ṣùgbọ́n náírà kankan kò ní wọ àkáǹtì kankan.",
  ],
  np_scan: [
    "If the shop has a Carepot code, point your phone's camera at it instead. It fills this in for you.",
    "If the shop get Carepot code, just point your phone camera for am. E go fill this one for you.",
    "Tí ṣọ́ọ̀bù náà bá ní kóòdù Carepot, ẹ kọ kámẹ́rà fóònù yín sí i. Yóò kọ èyí fún yín.",
  ],
  np_bad_address: [
    "That doesn't look like a Stellar address.",
    "That one no resemble Stellar address.",
    "Èyí kò jọ àdírẹ́sì Stellar.",
  ],

  // A shop's code
  code_from: ["From the shop's code", "From the shop code", "Láti orí kóòdù ṣọ́ọ̀bù náà"],
  code_trusted: [
    "Your family trusts this account.",
    "Your family trust this account.",
    "Ẹbí yín gbẹ́kẹ̀ lé àkáǹtì yìí.",
  ],
  code_new: [
    "That is the name on the code. Your family doesn't know this account yet, so they are asked first.",
    "Na the name wey dey the code be that. Your family never sabi this account, so we go ask dem first.",
    "Orúkọ tó wà lórí kóòdù nìyẹn. Ẹbí yín kò tíì mọ àkáǹtì yìí, nítorí náà a ó kọ́kọ́ bi wọ́n léèrè.",
  ],
  code_lookalike: [
    "Careful: this is not the {name} your family trusts. The name is alike, but the bank account is another one. Ask the shop before you pay.",
    "Shine your eye: this no be the {name} wey your family trust. The name resemble, but na another bank account. Ask the shop before you pay.",
    "Ẹ ṣọ́ra: èyí kì í ṣe {name} tí ẹbí yín gbẹ́kẹ̀ lé. Orúkọ náà jọra, ṣùgbọ́n àkáǹtì báńkì mìíràn ni. Ẹ bi ṣọ́ọ̀bù náà kí ẹ tó sanwó.",
  ],
  code_usual: [
    "Pay the {name} your family trusts",
    "Pay the {name} wey your family trust",
    "San án fún {name} tí ẹbí yín gbẹ́kẹ̀ lé",
  ],
  code_unknown: [
    "The bank doesn't know this account. Ask the shop for a new code.",
    "Bank no sabi this account. Tell the shop make dem give you new code.",
    "Báńkì kò mọ àkáǹtì yìí. Ẹ bèèrè kóòdù tuntun lọ́wọ́ ṣọ́ọ̀bù náà.",
  ],

  cat_medicine: ["Medicine", "Medicine", "Oògùn"],
  cat_hospital: ["Hospital", "Hospital", "Ilé ìwòsàn"],
  cat_food: ["Food", "Food", "Oúnjẹ"],
  cat_bills: ["Light and water", "Light and water", "Iná àti omi"],
  cat_school: ["School fees", "School fees", "Owó ilé ìwé"],
  cat_transport: ["Transport", "Transport", "Ọkọ̀"],
  cat_other: ["Other", "Other thing", "Òmíràn"],
} as const;
export type Key = keyof typeof WORDS;
const IDX: Record<Lang, 0 | 1 | 2> = { en: 0, pcm: 1, yo: 2 };

const KEY_LANG = "carepot.lang";
const KEY_BIG = "carepot.big";
const listeners = new Set<() => void>();
const read = <T extends string>(k: string, ok: readonly T[], d: T): T => {
  try {
    const v = localStorage.getItem(k);
    return ok.includes(v as T) ? (v as T) : d;
  } catch {
    return d;
  }
};
let state = {
  lang: read<Lang>(KEY_LANG, ["en", "pcm", "yo"], "en"),
  big: read(KEY_BIG, ["1", "0"], "0") === "1",
};
const emit = () => {
  document.documentElement.classList.toggle("big-text", state.big);
  for (const l of listeners) l();
};
if (typeof document !== "undefined") document.documentElement.classList.toggle("big-text", state.big);

export function setLang(lang: Lang) {
  state = { ...state, lang };
  try {
    localStorage.setItem(KEY_LANG, lang);
  } catch {}
  emit();
}
export function setBig(big: boolean) {
  state = { ...state, big };
  try {
    localStorage.setItem(KEY_BIG, big ? "1" : "0");
  } catch {}
  emit();
}

export function translate(lang: Lang, key: Key, vars: Record<string, string> = {}): string {
  const entry = (WORDS as Record<string, readonly string[]>)[key];
  if (!entry) return "";
  const s = entry[IDX[lang]] ?? "";
  return s.replace(/\{(\w+)\}/g, (_, v: string) => vars[v] ?? "");
}

/** Says something by its key. */
export type Say = (key: Key, vars?: Record<string, string>) => string;
/** For the screens that come in English only. */
export const english: Say = (key, vars) => translate("en", key, vars);

export function useI18n() {
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
  return {
    lang: s.lang,
    big: s.big,
    t: (key: Key, vars?: Record<string, string>) => translate(s.lang, key, vars),
  };
}
