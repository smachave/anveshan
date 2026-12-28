import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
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
