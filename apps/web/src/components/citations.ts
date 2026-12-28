import type { CitationRecord } from '../types'
import { extractCiteIds } from './latex'

const CITE_MARKER_RE = /[ \t]*\[cite:[^\]]*\]/g

export function stripCiteMarkers(text: string): string {
  if (!text) {
    return ''
  }
  let cleaned = text.replace(CITE_MARKER_RE, '')
  cleaned = cleaned.replace(/[ \t]{2,}/g, ' ')
  cleaned = cleaned.replace(/ +([.,;:!?])/g, '$1')
  return cleaned.trim()
}

const SUPERSCRIPT_DIGITS = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹']

export function toSuperscript(value: number): string {
  return String(value)
    .split('')
    .map((digit) => SUPERSCRIPT_DIGITS[Number(digit)] ?? digit)
    .join('')
}

export function getCitationNumbers(
  text: string,
  citations: CitationRecord[] | undefined,
  streaming: boolean,
): Map<string, number> {
  const citationIds = new Set(
    (citations ?? [])
      .map((citation) => citation.cite_id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0),
  )
  const numbers = new Map<string, number>()
  for (const citeId of extractCiteIds(text)) {
    if (!streaming && !citationIds.has(citeId)) {
      continue
    }
    if (!numbers.has(citeId)) {
      numbers.set(citeId, numbers.size + 1)
    }
  }
  return numbers
}

export function getCitationScopeLabel(mode: string): string {
  if (mode === 'document') {
    return 'Documents'
  }
  if (mode === 'web') {
    return 'Web'
  }
  if (mode === 'hybrid') {
    return 'Documents + Web'
  }
  return mode
}
