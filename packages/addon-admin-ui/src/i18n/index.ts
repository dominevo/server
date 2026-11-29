import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './en.json'
import it from './it.json'
import { browserLanguage, resolveUiLanguage, supportedLocaleOf } from '../lib/ui-language'

const STORAGE_KEY = 'dominevo_language'

// Plain node scripts (guards, codegen) import helpers that reach this module: no storage there.
const storage = typeof localStorage === 'undefined' ? null : localStorage
// The last resolved language is only a first-paint cache; once `auth.me` answers,
// `useApplyUiLanguage` applies profile -> browser -> default.
const savedLanguage =
  supportedLocaleOf(storage?.getItem(STORAGE_KEY)) ??
  resolveUiLanguage({ browser: browserLanguage() })

i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    it: { translation: it },
  },
  lng: savedLanguage,
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false, // React already escapes values
  },
})

// Persist language changes
i18n.on('languageChanged', (lng) => {
  storage?.setItem(STORAGE_KEY, lng)
  if (typeof document !== 'undefined') document.documentElement.lang = lng
})

// The channel addon pages (Module Federation remotes) read their language from:
// i18next is not a shared singleton, `<html lang>` is. See ui-library `useAddonT`.
if (typeof document !== 'undefined') document.documentElement.lang = i18n.language

export default i18n
