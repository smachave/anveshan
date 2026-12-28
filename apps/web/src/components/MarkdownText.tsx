import type { ReactNode } from 'react'
import { parseInlineSegments, renderLatex } from './latex'

interface MarkdownTextProps {
  text: string
  className?: string
}

const INLINE_PATTERN =
  /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|\[[^\]]+\]\([^)]+\))/g

const TOKEN_PATTERN = /\uE000(\d+)\uE001/g

function renderInline(text: string): ReactNode[] {
  const segments = parseInlineSegments(text)
  const tokenNodes: ReactNode[] = []
  let placeholderText = ''

  for (const segment of segments) {
    if (segment.type === 'text') {
      placeholderText += segment.value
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

  const renderTokens = (value: string): ReactNode[] => {
    const result: ReactNode[] = []
    let lastIndex = 0
    let match: RegExpExecArray | null
    TOKEN_PATTERN.lastIndex = 0
    while ((match = TOKEN_PATTERN.exec(value)) !== null) {
      if (match.index > lastIndex) {
        result.push(value.slice(lastIndex, match.index))
      }
      const node = tokenNodes[Number(match[1])]
      if (node !== undefined) {
        result.push(node)
      }
      lastIndex = match.index + match[0].length
    }
    if (lastIndex < value.length) {
      result.push(value.slice(lastIndex))
    }
    return result
  }

  const nodes: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  let key = 0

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

export function InlineText({ text }: { text: string }) {
  return <>{renderInline(text)}</>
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

export default function MarkdownText({ text, className = '' }: MarkdownTextProps) {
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
              {renderInline(block.text)}
            </p>
          )
        }
        if (block.type === 'ul') {
          return (
            <ul key={index} className="list-disc space-y-1 pl-5">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInline(item)}</li>
              ))}
            </ul>
          )
        }
        if (block.type === 'ol') {
          return (
            <ol key={index} className="list-decimal space-y-1 pl-5">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInline(item)}</li>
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
              {renderInline(block.text)}
            </blockquote>
          )
        }
        return <p key={index}>{renderInline(block.text)}</p>
      })}
    </div>
  )
}
