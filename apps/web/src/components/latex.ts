import katex from 'katex'

export type InlineSegment =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'math'; value: string; display: boolean }
  | { type: 'cite'; value: string }

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function renderLatex(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
    })
  } catch {
    return escapeHtml(tex)
  }
}

function isWhitespace(char: string): boolean {
  return /\s/.test(char)
}

function findLatexClose(
  text: string,
  start: number,
  closeChar: ')' | ']',
): number {
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === '\\' && text[i + 1] === closeChar) {
      let precedingBackslashes = 0
      for (let j = i - 1; j >= start && text[j] === '\\'; j--) {
        precedingBackslashes += 1
      }
      if (precedingBackslashes % 2 === 0) {
        return i
      }
      i += 1
    }
  }
  return -1
}

function findDoubleDollarClose(text: string, start: number): number {
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === '\\') {
      i += 1
      continue
    }
    if (text[i] === '$' && text[i + 1] === '$') {
      return i
    }
  }
  return -1
}

function findInlineDollarClose(text: string, start: number): number {
  for (let i = start; i < text.length; i++) {
    const char = text[i]
    if (char === '\n') {
      return -1
    }
    if (char === '\\') {
      i += 1
      continue
    }
    if (char === '$') {
      const previous = text[i - 1]
      const next = text[i + 1]
      if (isWhitespace(previous)) {
        continue
      }
      if (next !== undefined && /\d/.test(next)) {
        continue
      }
      return i
    }
  }
  return -1
}

export function parseInlineSegments(text: string): InlineSegment[] {
  const segments: InlineSegment[] = []
  let buffer = ''
  let index = 0

  const flush = () => {
    if (buffer) {
      segments.push({ type: 'text', value: buffer })
      buffer = ''
    }
  }

  while (index < text.length) {
    const char = text[index]

    if (char === '[' && text.startsWith('[cite:', index)) {
      const end = text.indexOf(']', index + 6)
      if (end !== -1) {
        const citeId = text.slice(index + 6, end).trim()
        if (citeId) {
          flush()
          segments.push({ type: 'cite', value: citeId })
          index = end + 1
          continue
        }
      }
    }

    if (char === '\\') {
      const next = text[index + 1]
      if (next === '(' || next === '[') {
        const closeChar = next === '(' ? ')' : ']'
        const end = findLatexClose(text, index + 2, closeChar)
        if (end !== -1) {
          const content = text.slice(index + 2, end)
          if (content.trim()) {
            flush()
            segments.push({
              type: 'math',
              value: content.trim(),
              display: next === '[',
            })
            index = end + 2
            continue
          }
        }
        buffer += char + next
        index += 2
        continue
      }
      if (next === '$') {
        buffer += '$'
        index += 2
        continue
      }
      if (next === '\\') {
        buffer += '\\\\'
        index += 2
        continue
      }
      buffer += char
      index += 1
      continue
    }

    if (char === '`') {
      const end = text.indexOf('`', index + 1)
      if (end !== -1) {
        flush()
        segments.push({ type: 'code', value: text.slice(index + 1, end) })
        index = end + 1
        continue
      }
      buffer += char
      index += 1
      continue
    }

    if (char === '$') {
      if (text[index + 1] === '$') {
        const end = findDoubleDollarClose(text, index + 2)
        if (end !== -1) {
          const content = text.slice(index + 2, end)
          if (content.trim()) {
            flush()
            segments.push({
              type: 'math',
              value: content.trim(),
              display: true,
            })
            index = end + 2
            continue
          }
        }
        buffer += '$$'
        index += 2
        continue
      }

      const next = text[index + 1]
      if (next !== undefined && !isWhitespace(next)) {
        const end = findInlineDollarClose(text, index + 1)
        if (end !== -1) {
          const content = text.slice(index + 1, end)
          if (content.trim()) {
            flush()
            segments.push({
              type: 'math',
              value: content.trim(),
              display: false,
            })
            index = end + 1
            continue
          }
        }
      }
      buffer += char
      index += 1
      continue
    }

    buffer += char
    index += 1
  }

  flush()
  return segments
}

export function extractCiteIds(text: string): string[] {
  const ids: string[] = []
  for (const segment of parseInlineSegments(text)) {
    if (segment.type === 'cite') {
      ids.push(segment.value)
    }
  }
  return ids
}
