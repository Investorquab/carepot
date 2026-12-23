import { useSyncExternalStore } from "react";

/**
 * Labels on the parent's screens (home and Pay) in English, Nigerian Pidgin and
 * Yoruba, plus a bigger-text switch. Both are kept on this device only.
 * The Pidgin and Yoruba were written by the Carepot team and still need a
 * native speaker's review.
 */
export type Lang = "en" | "pcm" | "yo";
export const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "pcm", label: "Pidgin" },
  { id: "yo", label: "Yorùbá" },
];

const S = {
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
  cat_medicine: ["Medicine", "Medicine", "Oògùn"],
  cat_hospital: ["Hospital", "Hospital", "Ilé ìwòsàn"],
  cat_food: ["Food", "Food", "Oúnjẹ"],
  cat_bills: ["Light and water", "Light and water", "Iná àti omi"],
  cat_school: ["School fees", "School fees", "Owó ilé ìwé"],
  cat_transport: ["Transport", "Transport", "Ọkọ̀"],
  cat_other: ["Other", "Other thing", "Òmíràn"],
} as const;
export type Key = keyof typeof S;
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
  const entry = (S as Record<string, readonly string[]>)[key];
  if (!entry) return "";
  const s = entry[IDX[lang]] ?? "";
  return s.replace(/\{(\w+)\}/g, (_, v: string) => vars[v] ?? "");
}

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
