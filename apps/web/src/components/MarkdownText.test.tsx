import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CitationRecord } from '../types'
import MarkdownText, { InlineText } from './MarkdownText'

describe('MarkdownText LaTeX rendering', () => {
  it('renders inline dollar math', () => {
    const { container } = render(
      <MarkdownText text="Energy is $E=mc^2$ exactly." />,
    )

    expect(screen.getByTestId('math-inline')).toBeInTheDocument()
    expect(container.querySelector('.katex')).toBeInTheDocument()
    expect(container.textContent).not.toContain('$E=mc^2$')
  })

  it('renders inline backslash-parenthesis math', () => {
    const { container } = render(
      <MarkdownText text={'Area is \\(\\pi r^2\\).'} />,
    )

    expect(screen.getByTestId('math-inline')).toBeInTheDocument()
    expect(container.querySelector('.katex')).toBeInTheDocument()
  })

  it('renders multi-line dollar display math as a block', () => {
    const { container } = render(
      <MarkdownText
        text={'Before\n\n$$\n\\frac{a}{b}\n$$\n\nAfter'}
      />,
    )

    expect(screen.getByTestId('math-block')).toBeInTheDocument()
    expect(container.querySelector('.katex-display')).toBeInTheDocument()
    expect(container).toHaveTextContent('Before')
    expect(container).toHaveTextContent('After')
  })

  it('renders bracket display math as a block', () => {
    const { container } = render(<MarkdownText text={'\\[x^2 + y^2\\]'} />)

    expect(screen.getByTestId('math-block')).toBeInTheDocument()
    expect(container.querySelector('.katex-display')).toBeInTheDocument()
  })

  it('does not render math inside code spans', () => {
    const { container } = render(
      <MarkdownText text={'Use `$x$` and `\\(y\\)` literally.'} />,
    )

    expect(container.querySelector('.katex')).toBeNull()
    expect(screen.getByText('$x$')).toBeInTheDocument()
    expect(screen.getByText('\\(y\\)')).toBeInTheDocument()
  })

  it('leaves currency amounts as plain text', () => {
    const { container } = render(
      <MarkdownText text="It costs $5 and $10 today." />,
    )

    expect(container.querySelector('.katex')).toBeNull()
    expect(container).toHaveTextContent('It costs $5 and $10 today.')
  })

  it('keeps markdown emphasis working around math', () => {
    const { container } = render(
      <MarkdownText text={'**Energy $E=mc^2$ matters**'} />,
    )

    const strong = container.querySelector('strong')
    expect(strong).not.toBeNull()
    expect(strong?.querySelector('.katex')).not.toBeNull()
  })

  it('renders malformed LaTeX without throwing', () => {
    const { container } = render(<MarkdownText text={'$\\frac{1}{$'} />)

    expect(container.querySelector('.katex-error')).toBeInTheDocument()
  })

  it('leaves unclosed delimiters as plain text while streaming', () => {
    const { container } = render(<MarkdownText text={'Streaming $x^2'} />)

    expect(container.querySelector('.katex')).toBeNull()
    expect(container).toHaveTextContent('Streaming $x^2')
  })

  it('renders escaped dollar signs literally', () => {
    const { container } = render(<MarkdownText text={'Price is \\$5.'} />)

    expect(container.querySelector('.katex')).toBeNull()
    expect(container).toHaveTextContent('Price is $5.')
  })
})

describe('InlineText', () => {
  it('renders inline math and markdown without a wrapper element', () => {
    const { container } = render(
      <p data-testid="inline-host">
        <InlineText text={'Value $x^2$ and **bold**'} />
      </p>,
    )

    const host = screen.getByTestId('inline-host')
    expect(host.querySelector('.katex')).not.toBeNull()
    expect(host.querySelector('strong')).toHaveTextContent('bold')
  })
})

describe('MarkdownText citations', () => {
  const citations: CitationRecord[] = [
    { cite_id: 'kb-1', kind: 'document', title: 'notes.txt' },
    { cite_id: 'web-1', kind: 'web', title: 'Web source' },
    { cite_id: 'kb-2', kind: 'document', title: 'biology.pdf' },
  ]

  it('renders superscripts numbered by first appearance and groups adjacent markers', () => {
    const onCitationClick = vi.fn()
    render(
      <MarkdownText
        text="First [cite:kb-1] then [cite:web-1][cite:kb-2] and again [cite:kb-1]."
        citations={citations}
        onCitationClick={onCitationClick}
      />,
    )

    const first = screen.getAllByTestId('citation-sup-kb-1')
    expect(first).toHaveLength(2)
    expect(first[0]).toHaveTextContent('¹')
    expect(first[1]).toHaveTextContent('¹')
    const web = screen.getByTestId('citation-sup-web-1')
    const second = screen.getByTestId('citation-sup-kb-2')
    expect(web).toHaveTextContent('²')
    expect(second).toHaveTextContent('³')
    expect(web.closest('sup')).toBe(second.closest('sup'))
    expect(web.closest('sup')).toHaveTextContent('²,³')

    fireEvent.click(web)
    expect(onCitationClick).toHaveBeenCalledWith(
      ['web-1', 'kb-2'],
      expect.any(HTMLElement),
    )
  })

  it('does not parse markers inside code spans or math', () => {
    const { container } = render(
      <MarkdownText
        text={'Use `[cite:kb-1]` and $[cite:kb-1]$ literally [cite:kb-1].'}
        citations={citations}
      />,
    )

    expect(screen.getAllByTestId('citation-sup-kb-1')).toHaveLength(1)
    expect(container).toHaveTextContent('[cite:kb-1]')
  })

  it('drops markers that do not resolve to a citation', () => {
    render(
      <MarkdownText
        text="Known [cite:kb-1] unknown [cite:missing]."
        citations={citations}
      />,
    )

    expect(screen.getByTestId('citation-sup-kb-1')).toBeInTheDocument()
    expect(screen.queryByTestId('citation-sup-missing')).not.toBeInTheDocument()
    expect(screen.queryByText(/\[cite:/)).not.toBeInTheDocument()
  })

  it('renders unresolved markers as plain superscripts while streaming', () => {
    const onCitationClick = vi.fn()
    render(
      <MarkdownText
        text="Streaming [cite:kb-1] and [cite:future]"
        citations={citations}
        streaming
        onCitationClick={onCitationClick}
      />,
    )

    const known = screen.getByTestId('citation-sup-kb-1')
    expect(known.tagName).toBe('BUTTON')
    const future = screen.getByTestId('citation-sup-future')
    expect(future.tagName).toBe('SPAN')
    expect(future).toHaveTextContent('²')
    expect(screen.queryByText(/\[cite:/)).not.toBeInTheDocument()
  })

  it('renders clickable citations in InlineText', () => {
    const onCitationClick = vi.fn()
    render(
      <p>
        <InlineText
          text="Summary [cite:kb-1]."
          citations={citations}
          onCitationClick={onCitationClick}
        />
      </p>,
    )

    const sup = screen.getByTestId('citation-sup-kb-1')
    expect(sup).toHaveTextContent('¹')
    expect(screen.queryByText(/\[cite:/)).not.toBeInTheDocument()
    fireEvent.click(sup)
    expect(onCitationClick).toHaveBeenCalledWith(
      ['kb-1'],
      expect.any(HTMLElement),
    )
  })
})
