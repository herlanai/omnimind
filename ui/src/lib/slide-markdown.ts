import type PptxGenJS from 'pptxgenjs'
import { markdownHTML } from './markdown'
import { embeddedSlideImage } from './slide-images'

export function slideTitleHTML(title: string, portable = false) {
  const text = title.replace(/^ {0,3}#{1,6}[ \t]+/, '')
  return markdownHTML(text, false, portable, 'inline')
}

export function slideBodyHTML(body: string, portable = false) {
  return markdownHTML(body, false, portable, 'lines', embeddedSlideImage)
}

const blockTags = new Set(['BLOCKQUOTE', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'P', 'PRE', 'UL', 'OL', 'TABLE', 'TR'])
const headingTags = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6'])

export function slideTextRuns(html: string): PptxGenJS.TextProps[] {
  const template = document.createElement('template')
  template.innerHTML = html
  const runs: PptxGenJS.TextProps[] = []
  let lineBreak = false

  function add(text: string, options: PptxGenJS.TextPropsOptions) {
    if (!text) return
    const previous = runs.at(-1)
    if (previous && lineBreak) previous.options = { ...previous.options, breakLine: true }
    runs.push({ text, options })
    lineBreak = false
  }

  function visit(node: Node, options: PptxGenJS.TextPropsOptions, depth = 0) {
    if (node.nodeType === Node.TEXT_NODE) {
      const raw = node.textContent ?? ''
      if (node.parentElement?.closest('pre')) {
        add(raw, options)
        return
      }
      const text = raw.replace(/[ \t\r\n]+/g, ' ')
      if (text.trim()) add(lineBreak ? text.trimStart() : text, options)
      else if (!lineBreak && runs.length > 0 && !raw.includes('\n')) add(text, options)
      return
    }
    if (!(node instanceof Element)) return
    const tag = node.tagName
    if (tag === 'BR' || tag === 'HR') {
      lineBreak = true
      return
    }
    if (node.localName === 'math') {
      add(node.querySelector('annotation')?.textContent || node.textContent || '', options)
      return
    }
    if (tag === 'IMG') {
      add(node.getAttribute('alt') ?? '', options)
      return
    }
    if (tag === 'INPUT') {
      if (node.getAttribute('type') === 'checkbox') add(node.hasAttribute('checked') ? '☑ ' : '☐ ', options)
      return
    }

    const block = blockTags.has(tag)
    if (block) lineBreak = true
    const next = { ...options }
    if (tag === 'STRONG' || headingTags.has(tag)) next.bold = true
    if (tag === 'EM' || tag === 'BLOCKQUOTE') next.italic = true
    if (tag === 'DEL') next.strike = true
    if (tag === 'CODE' || tag === 'PRE') next.fontFace = 'Menlo'
    if (tag === 'TH' || tag === 'TD') {
      if (node.previousElementSibling) add('  |  ', options)
      if (tag === 'TH') next.bold = true
    }
    if (tag === 'UL' || tag === 'OL') {
      let item = Number(node.getAttribute('start') || 1)
      for (const child of Array.from(node.children)) {
        lineBreak = true
        const marker = tag === 'OL' ? String(item++) + '. ' : '• '
        add('  '.repeat(depth) + marker, options)
        for (const content of Array.from(child.childNodes)) {
          if (content instanceof Element && content.tagName === 'P') {
            for (const paragraph of Array.from(content.childNodes)) visit(paragraph, next, depth + 1)
            lineBreak = true
          } else visit(content, next, depth + 1)
        }
      }
    } else {
      for (const child of Array.from(node.childNodes)) visit(child, next, depth)
    }
    if (block) lineBreak = true
  }

  for (const child of Array.from(template.content.childNodes)) visit(child, {})
  return runs.length ? runs : [{ text: ' ' }]
}
