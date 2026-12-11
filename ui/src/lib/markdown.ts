import DOMPurify from 'dompurify'
import { Marked, type TokenizerAndRendererExtension } from 'marked'
import { matchBlockMath, matchInlineMath, renderMath } from './math'

const highlight: TokenizerAndRendererExtension = {
  name: 'highlight',
  level: 'inline',
  start: (source) => source.indexOf('=='),
  tokenizer(source) {
    const match = /^==([^=\n]+)==/.exec(source)
    if (!match?.[1]?.trim()) return
    return { type: 'highlight', raw: match[0], tokens: this.lexer.inlineTokens(match[1].trim()) }
  },
  renderer(token) {
    return '<mark>' + this.parser.parseInline(token.tokens ?? []) + '</mark>'
  },
}

export function markdownHTML(body: string, assistant = false, portable = false, mode?: 'lines' | 'inline', extra?: TokenizerAndRendererExtension) {
  const formulas: string[] = []
  const prefix = 'omnimind-formula-' + crypto.randomUUID()

  function formulaRenderer(latex: string, display: boolean) {
    // Insert trusted KaTeX output only after sanitizing all document markup.
    const index = formulas.push(renderMath(latex, display, portable ? 'mathml' : 'htmlAndMathml')) - 1
    return `<span data-formula-slot="${prefix}-${index}"></span>`
  }

  const markdown = new Marked({
    extensions: [
      highlight,
      ...(extra ? [extra] : []),
      {
        name: 'blockMath', level: 'block',
        start: (source) => source.search(/(?:^|\n)\$\$(?!\$)/),
        tokenizer: matchBlockMath,
        renderer: (token) => formulaRenderer(token.latex, true) + '\n',
      },
      {
        name: 'inlineMath', level: 'inline',
        start: (source) => source.indexOf('$'),
        tokenizer: matchInlineMath,
        renderer: (token) => formulaRenderer(token.latex, false),
      },
    ],
  })
  const html = mode === 'inline'
    ? markdown.parseInline(body, { async: false })
    : markdown.parse(body, { async: false, breaks: mode === 'lines' })
  const sanitized = assistant ? DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p', 'span', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'mark', 'a', 'blockquote', 'ul', 'ol', 'li', 'hr', 'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    ALLOWED_ATTR: ['href', 'title', 'start', 'data-formula-slot'],
  }) : DOMPurify.sanitize(html, mode === 'inline' ? {
    ALLOWED_TAGS: ['span', 'strong', 'em', 'del', 'mark', 'code', 'br'],
    ALLOWED_ATTR: ['data-formula-slot'],
  } : undefined)
  return sanitized.replace(new RegExp(`<span data-formula-slot="${prefix}-(\\d+)"></span>`, 'g'),
    (_, index: string) => formulas[Number(index)] ?? '')
}
