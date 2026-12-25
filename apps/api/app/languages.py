from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Language:
    code: str
    name: str
    tts_speaker: str


SUPPORTED_LANGUAGES: tuple[Language, ...] = (
    Language("en-IN", "English", "aparna_en_edtech"),
    Language("hi-IN", "Hindi", "ishita_hi_edtech"),
    Language("bn-IN", "Bengali", "roopa_bn_conversational"),
    Language("kn-IN", "Kannada", "chaitra_kn_narration"),
    Language("ml-IN", "Malayalam", "sreejith_ml_customer"),
    Language("ta-IN", "Tamil", "gokul_ta_narration"),
    Language("mr-IN", "Marathi", "mrunal_mr_narration"),
    Language("te-IN", "Telugu", "kavitha_te_narration"),
    Language("pa-IN", "Punjabi", "harpreet_pa_narration"),
    Language("gu-IN", "Gujarati", "pooja_gu_conversational"),
    Language("od-IN", "Odia", "ipsita_or_customer"),
)

LANGUAGE_BY_CODE: dict[str, Language] = {lang.code: lang for lang in SUPPORTED_LANGUAGES}
DEFAULT_LANGUAGE_CODE = "en-IN"
DEFAULT_TTS_SPEAKERS: dict[str, str] = {
    lang.code: lang.tts_speaker for lang in SUPPORTED_LANGUAGES
}


def is_supported_language(code: str) -> bool:
    return code in LANGUAGE_BY_CODE


def default_speaker_for(code: str) -> str:
    return LANGUAGE_BY_CODE[code].tts_speaker
