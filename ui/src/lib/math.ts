import katex, { type KatexOptions } from 'katex'

export const mathOptions: KatexOptions = {
  trust: false,
  strict: 'ignore',
  throwOnError: false,
  maxExpand: 600,
  maxSize: 40,
}

export function matchInlineMath(source: string) {
  const match = /^\$(?![$\s])((?:\\[^\r\n]|[^\\$`\r\n])+?)\$(?![$0-9])/.exec(source)
  if (!match?.[1] || /\s$/.test(match[1])) return
  return { type: 'inlineMath', raw: match[0], latex: match[1] }
}

export function matchBlockMath(source: string) {
  const match = /^\$\$(?!\$)((?:\\[\s\S]|[^\\$])+?)\$\$[ \t]*(?:\r?\n|$)/.exec(source)
  const latex = match?.[1]?.trim()
  if (match && latex) return { type: 'blockMath', raw: match[0], latex }
}

export function renderMath(latex: string, displayMode: boolean, output: KatexOptions['output'] = 'htmlAndMathml') {
  return katex.renderToString(latex, { ...mathOptions, displayMode, output })
}

export function mathError(latex: string, displayMode: boolean) {
  try {
    katex.renderToString(latex, { ...mathOptions, displayMode, throwOnError: true })
    return ''
  } catch (error) {
    return error instanceof Error ? error.message.replace(/^KaTeX parse error:\s*/, '') : '无法解析该公式'
  }
}
