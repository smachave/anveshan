import type { NodeRecord } from '../types'

export function getDigestSummary(node: NodeRecord): string {
  return node.summary?.trim() || node.hook
}

function ensureSentence(text: string): string {
  return /[.!?।]$/.test(text) ? text : `${text}.`
}

export function buildDigestSpeech(node: NodeRecord): string {
  const parts = [node.hook, node.summary ?? '', ...node.key_points]
    .map((part) => part.trim())
    .filter(Boolean)
  return parts.map(ensureSentence).join(' ')
}
