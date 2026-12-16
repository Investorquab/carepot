import { LANGS, type Lang, setBig, setLang, useI18n } from "../lib/i18n";

/** Language and text size, shown on the parent's screens. */
export function DisplayPrefs() {
  const { lang, big, t } = useI18n();
  return (
    <div className="prefs row">
      <label className="row small">
        <span>{t("language")}</span>
        <select className="input" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
          {LANGS.map((l) => (
            <option key={l.id} value={l.id} lang={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="chip" aria-pressed={big} onClick={() => setBig(!big)}>
        {t("big_text")}
      </button>
    </div>
  );
}
