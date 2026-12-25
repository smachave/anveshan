export interface LanguageOption {
  code: string
  name: string
  ttsSpeaker: string
}

export const LANGUAGES: LanguageOption[] = [
  { code: 'en-IN', name: 'English', ttsSpeaker: 'aparna_en_edtech' },
  { code: 'hi-IN', name: 'Hindi', ttsSpeaker: 'ishita_hi_edtech' },
  { code: 'bn-IN', name: 'Bengali', ttsSpeaker: 'roopa_bn_conversational' },
  { code: 'kn-IN', name: 'Kannada', ttsSpeaker: 'chaitra_kn_narration' },
  { code: 'ml-IN', name: 'Malayalam', ttsSpeaker: 'sreejith_ml_customer' },
  { code: 'ta-IN', name: 'Tamil', ttsSpeaker: 'gokul_ta_narration' },
  { code: 'mr-IN', name: 'Marathi', ttsSpeaker: 'mrunal_mr_narration' },
  { code: 'te-IN', name: 'Telugu', ttsSpeaker: 'kavitha_te_narration' },
  { code: 'pa-IN', name: 'Punjabi', ttsSpeaker: 'harpreet_pa_narration' },
  { code: 'gu-IN', name: 'Gujarati', ttsSpeaker: 'pooja_gu_conversational' },
  { code: 'od-IN', name: 'Odia', ttsSpeaker: 'ipsita_or_customer' },
]

export const LANGUAGE_BY_CODE: Record<string, LanguageOption> = Object.fromEntries(
  LANGUAGES.map((language) => [language.code, language]),
)

export const MODE_LABELS: Record<string, string> = {
  document: 'Document',
  web: 'Web',
  hybrid: 'Both',
}
