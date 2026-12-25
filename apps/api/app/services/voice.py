from __future__ import annotations

import re

MAX_TTS_CHARS = 1500
MAX_AUDIO_BYTES = 10 * 1024 * 1024  # 10 MB; comfortably covers ~60s of WebM/Opus

_CITE_MARKER_RE = re.compile(r"\[cite:[^\]]*\]")
_CODE_FENCE_RE = re.compile(r"```[a-zA-Z0-9_-]*\n?")
_IMAGE_RE = re.compile(r"!\[([^\]]*)\]\([^)]+\)")
_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_HEADING_RE = re.compile(r"(?m)^\s{0,3}#{1,6}\s+")
_QUOTE_RE = re.compile(r"(?m)^\s{0,3}>\s?")
_LIST_RE = re.compile(r"(?m)^\s{0,3}(?:[-*+•]|\d+[.)])\s+")
_BOLD_RE = re.compile(r"(\*\*|__)(.*?)\1")
_ITALIC_RE = re.compile(r"(?<!\w)(\*|_)(.*?)\1(?!\w)")
_INLINE_CODE_RE = re.compile(r"`([^`]*)`")
_HR_RE = re.compile(r"(?m)^\s*(?:---+|\*\*\*+|___+)\s*$")


def strip_markdown(text: str) -> str:
    """Turn Markdown into plain text suitable for speech synthesis."""
    if not text:
        return ""
    value = text.replace("\r\n", "\n").replace("\r", "\n")
    value = _CITE_MARKER_RE.sub("", value)
    value = _CODE_FENCE_RE.sub(" ", value)
    value = value.replace("```", " ")
    value = _IMAGE_RE.sub(r"\1", value)
    value = _LINK_RE.sub(r"\1", value)
    value = _HEADING_RE.sub("", value)
    value = _QUOTE_RE.sub("", value)
    value = _LIST_RE.sub("", value)
    value = _HR_RE.sub(" ", value)
    value = _BOLD_RE.sub(r"\2", value)
    value = _ITALIC_RE.sub(r"\2", value)
    value = _INLINE_CODE_RE.sub(r"\1", value)
    value = re.sub(r"[ \t]+", " ", value)
    lines = [line.strip() for line in value.splitlines()]
    value = "\n".join(line for line in lines if line)
    return value.strip()
