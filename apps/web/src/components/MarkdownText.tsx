import { Fragment, useMemo, type ReactNode } from 'react'
import type { CitationRecord } from '../types'
import { getCitationNumbers, toSuperscript } from './citations'
import { parseInlineSegments, renderLatex } from './latex'

interface MarkdownTextProps {
  text: string
  className?: string
  citations?: CitationRecord[]
  streaming?: boolean
  onCitationClick?: (citeIds: string[], anchor: HTMLElement) => void
}

interface InlineRenderOptions {
  citations?: CitationRecord[]
  citationNumbers?: Map<string, number>
  streaming?: boolean
  onCitationClick?: (citeIds: string[], anchor: HTMLElement) => void
}

const INLINE_PATTERN =
  /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|\[[^\]]+\]\([^)]+\))/g

const TOKEN_PATTERN = /\uE000(\d+)\uE001|\uE002(\d+)\uE003/g

function renderInline(
  text: string,
  options: InlineRenderOptions = {},
): ReactNode[] {
  const {
    citations = [],
    citationNumbers = new Map<string, number>(),
    streaming = false,
    onCitationClick,
  } = options
  const citationMap = new Map<string, CitationRecord>()
  for (const citation of citations) {
    if (citation.cite_id) {
      citationMap.set(citation.cite_id, citation)
    }
  }

  const segments = parseInlineSegments(text)
  const tokenNodes: ReactNode[] = []
  const citeTokens: string[] = []
  let placeholderText = ''

  for (const segment of segments) {
    if (segment.type === 'text') {
      placeholderText += segment.value
      continue
    }
    if (segment.type === 'cite') {
      const index = citeTokens.length
      citeTokens.push(segment.value)
      placeholderText += `\uE002${index}\uE003`
      continue
    }
    const index = tokenNodes.length
    if (segment.type === 'code') {
      tokenNodes.push(
        <code
          key={`token-${index}`}
          className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[0.85em] text-stone-800"
        >
          {segment.value}
        </code>,
      )
    } else {
      tokenNodes.push(
        <span
          key={`token-${index}`}
          data-testid={segment.display ? 'math-block' : 'math-inline'}
          className={segment.display ? 'block overflow-x-auto py-1' : undefined}
          dangerouslySetInnerHTML={{
            __html: renderLatex(segment.value, segment.display),
          }}
        />,
      )
    }
    placeholderText += `\uE000${index}\uE001`
  }

  let key = 0

  const renderCitationGroup = (ids: string[]): ReactNode => {
    const renderableIds = ids.filter((id) => {
      if (streaming) {
        return citationNumbers.has(id)
      }
      return citationMap.has(id) && citationNumbers.has(id)
    })
    if (renderableIds.length === 0) {
      return null
    }
    const canClick =
      Boolean(onCitationClick) &&
      renderableIds.some((id) => citationMap.has(id))
    return (
      <sup
        key={key++}
        className="ml-0.5 align-super text-[0.7em] font-semibold leading-none"
      >
        {renderableIds.map((id, index) => {
          const number = citationNumbers.get(id) ?? index + 1
          const resolved = citationMap.has(id)
          return (
            <Fragment key={`${id}-${index}`}>
              {index > 0 && <span className="text-stone-400">,</span>}
              {canClick && resolved ? (
                <button
                  type="button"
                  data-testid={`citation-sup-${id}`}
                  aria-label={`Source ${number}`}
                  onClick={(event) =>
                    onCitationClick?.(renderableIds, event.currentTarget)
                  }
                  className="rounded px-0.5 text-moss underline decoration-dotted underline-offset-2 hover:bg-leaf"
                >
                  {toSuperscript(number)}
                </button>
              ) : (
                <span data-testid={`citation-sup-${id}`} className="text-moss">
                  {toSuperscript(number)}
                </span>
              )}
            </Fragment>
          )
        })}
      </sup>
    )
  }

  const renderTokens = (value: string): ReactNode[] => {
    const parts: Array<
      | { type: 'text'; value: string }
      | { type: 'token'; index: number }
      | { type: 'cite'; citeId: string }
    > = []
    let lastIndex = 0
    let match: RegExpExecArray | null
    TOKEN_PATTERN.lastIndex = 0
    while ((match = TOKEN_PATTERN.exec(value)) !== null) {
      if (match.index > lastIndex) {
        parts.push({ type: 'text', value: value.slice(lastIndex, match.index) })
      }
      if (match[1] !== undefined) {
        parts.push({ type: 'token', index: Number(match[1]) })
      } else {
        parts.push({
          type: 'cite',
          citeId: citeTokens[Number(match[2])] ?? '',
        })
      }
      lastIndex = match.index + match[0].length
    }
    if (lastIndex < value.length) {
      parts.push({ type: 'text', value: value.slice(lastIndex) })
    }

    const result: ReactNode[] = []
    let index = 0
    while (index < parts.length) {
      const part = parts[index]
      if (part.type === 'text') {
        result.push(part.value)
        index += 1
        continue
      }
      if (part.type === 'token') {
        const node = tokenNodes[part.index]
        if (node !== undefined) {
          result.push(node)
        }
        index += 1
        continue
      }
      const groupIds: string[] = [part.citeId]
      let nextIndex = index + 1
      while (nextIndex < parts.length) {
        const next = parts[nextIndex]
        if (next.type === 'text' && next.value.trim() === '') {
          const after = parts[nextIndex + 1]
          if (after && after.type === 'cite') {
            groupIds.push(after.citeId)
            nextIndex += 2
            continue
          }
        }
        if (next.type === 'cite') {
          groupIds.push(next.citeId)
          nextIndex += 1
          continue
        }
        break
      }
      const groupNode = renderCitationGroup(groupIds)
      if (groupNode !== null) {
        result.push(groupNode)
      }
      index = nextIndex
    }
    return result
  }

  const nodes: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  INLINE_PATTERN.lastIndex = 0
  while ((match = INLINE_PATTERN.exec(placeholderText)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(...renderTokens(placeholderText.slice(lastIndex, match.index)))
    }
    const token = match[0]
    if (token.startsWith('**') || token.startsWith('__')) {
      nodes.push(
        <strong key={key++} className="font-semibold text-ink">
          {renderTokens(token.slice(2, -2))}
        </strong>,
      )
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
      if (linkMatch) {
        const [, label, href] = linkMatch
        if (/^https?:\/\//i.test(href)) {
          nodes.push(
            <a
              key={key++}
              href={href}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-moss underline"
            >
              {renderTokens(label)}
            </a>,
          )
        } else {
          nodes.push(...renderTokens(label))
        }
      } else {
        nodes.push(...renderTokens(token))
      }
    } else {
      nodes.push(
        <em key={key++} className="italic">
          {renderTokens(token.slice(1, -1))}
        </em>,
      )
    }
    lastIndex = match.index + token.length
  }
  if (lastIndex < placeholderText.length) {
    nodes.push(...renderTokens(placeholderText.slice(lastIndex)))
  }
  return nodes
}

interface InlineTextProps {
  text: string
  citations?: CitationRecord[]
  streaming?: boolean
  onCitationClick?: (citeIds: string[], anchor: HTMLElement) => void
}

export function InlineText({
  text,
  citations,
  streaming = false,
  onCitationClick,
}: InlineTextProps) {
  const citationNumbers = useMemo(
    () => getCitationNumbers(text, citations, streaming),
    [text, citations, streaming],
  )
  return (
    <>
      {renderInline(text, {
        citations,
        citationNumbers,
        streaming,
        onCitationClick,
      })}
    </>
  )
}

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'math'; text: string }

function displayMathDelimiter(
  line: string,
): { open: string; close: string } | null {
  if (line.startsWith('$$')) {
    return { open: '$$', close: '$$' }
  }
  if (line.startsWith('\\[')) {
    return { open: '\\[', close: '\\]' }
  }
  return null
}

function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let paragraph: string[] = []
  let list: { type: 'ul' | 'ol'; items: string[] } | null = null
  let quote: string[] = []

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: 'paragraph', text: paragraph.join(' ') })
      paragraph = []
    }
  }
  const flushList = () => {
    if (list) {
      blocks.push(list)
      list = null
    }
  }
  const flushQuote = () => {
    if (quote.length > 0) {
      blocks.push({ type: 'quote', text: quote.join(' ') })
      quote = []
    }
  }
  const flushAll = () => {
    flushParagraph()
    flushList()
    flushQuote()
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) {
      flushAll()
      continue
    }

    const mathDelimiter = displayMathDelimiter(line)
    if (mathDelimiter) {
      const { open, close } = mathDelimiter
      const rest = line.slice(open.length)
      const sameLineEnd = rest.indexOf(close)
      if (sameLineEnd !== -1) {
        const content = rest.slice(0, sameLineEnd).trim()
        const trailing = rest.slice(sameLineEnd + close.length).trim()
        flushAll()
        if (content) {
          blocks.push({ type: 'math', text: content })
        }
        if (trailing) {
          paragraph.push(trailing)
        }
        continue
      }

      const collected: string[] = []
      if (rest.trim()) {
        collected.push(rest)
      }
      let endLine = -1
      let trailing = ''
      for (let j = i + 1; j < lines.length; j++) {
        const candidate = lines[j].trim()
        const closeIndex = candidate.indexOf(close)
        if (closeIndex !== -1) {
          const before = candidate.slice(0, closeIndex).trim()
          if (before) {
            collected.push(before)
          }
          trailing = candidate.slice(closeIndex + close.length).trim()
          endLine = j
          break
        }
        collected.push(lines[j])
      }
      if (endLine !== -1) {
        flushAll()
        const content = collected.join('\n').trim()
        if (content) {
          blocks.push({ type: 'math', text: content })
        }
        if (trailing) {
          paragraph.push(trailing)
        }
        i = endLine
        continue
      }

      flushAll()
      paragraph.push(
        lines
          .slice(i)
          .map((raw) => raw.trim())
          .filter(Boolean)
          .join(' '),
      )
      break
    }

    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line)
    if (headingMatch) {
      flushAll()
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      })
      continue
    }
    const bulletMatch = /^[-*•]\s+(.*)$/.exec(line)
    if (bulletMatch) {
      flushParagraph()
      flushQuote()
      if (!list || list.type !== 'ul') {
        flushList()
        list = { type: 'ul', items: [] }
      }
      list.items.push(bulletMatch[1].trim())
      continue
    }
    const orderedMatch = /^\d+[.)]\s+(.*)$/.exec(line)
    if (orderedMatch) {
      flushParagraph()
      flushQuote()
      if (!list || list.type !== 'ol') {
        flushList()
        list = { type: 'ol', items: [] }
      }
      list.items.push(orderedMatch[1].trim())
      continue
    }
    const quoteMatch = /^>\s?(.*)$/.exec(line)
    if (quoteMatch) {
      flushParagraph()
      flushList()
      quote.push(quoteMatch[1].trim())
      continue
    }
    flushList()
    flushQuote()
    paragraph.push(line)
  }
  flushAll()
  return blocks
}

export default function MarkdownText({
  text,
  className = '',
  citations,
  streaming = false,
  onCitationClick,
}: MarkdownTextProps) {
  const citationNumbers = useMemo(
    () => getCitationNumbers(text, citations, streaming),
    [text, citations, streaming],
  )
  const options: InlineRenderOptions = {
    citations,
    citationNumbers,
    streaming,
    onCitationClick,
  }
  const blocks = parseBlocks(text)
  return (
    <div className={`space-y-2 text-sm leading-relaxed text-stone-700 ${className}`}>
      {blocks.map((block, index) => {
        if (block.type === 'math') {
          return (
            <div
              key={index}
              data-testid="math-block"
              className="overflow-x-auto py-1"
              dangerouslySetInnerHTML={{
                __html: renderLatex(block.text, true),
              }}
            />
          )
        }
        if (block.type === 'heading') {
          const headingClass =
            block.level <= 2
              ? 'text-base font-semibold text-ink'
              : 'text-sm font-semibold text-ink'
          return (
            <p key={index} className={headingClass}>
              {renderInline(block.text, options)}
            </p>
          )
        }
        if (block.type === 'ul') {
          return (
            <ul key={index} className="list-disc space-y-1 pl-5">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInline(item, options)}</li>
              ))}
            </ul>
          )
        }
        if (block.type === 'ol') {
          return (
            <ol key={index} className="list-decimal space-y-1 pl-5">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInline(item, options)}</li>
              ))}
            </ol>
          )
        }
        if (block.type === 'quote') {
          return (
            <blockquote
              key={index}
              className="border-l-2 border-stone-300 pl-3 italic text-stone-600"
            >
              {renderInline(block.text, options)}
            </blockquote>
          )
        }
        return <p key={index}>{renderInline(block.text, options)}</p>
      })}
    </div>
  )
}
