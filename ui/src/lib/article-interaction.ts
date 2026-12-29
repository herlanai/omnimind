import type { ArticleDesign } from './article-layout'

// Keep the full article outside the interactive strip. Losing SVG or scrolling in
// a third-party editor must never cost the reader a paragraph or an image.
export const interactions = [
  { id: 'tap', label: '点按版', hint: '点按导读卡片，逐页翻看文章要点。' },
  { id: 'swipe', label: '横滑版', hint: '左右滑动导读卡片，浏览各节摘录。' },
  { id: 'static', label: '静态版', hint: '保留图文排版，适合不支持交互的客户端。' },
] as const

export type Interaction = typeof interactions[number]['id']
type Card = { heading: string; excerpt: string }

export function wechatImages(input: string, count: number) {
  const urls = input.trim().split(/\s+/).filter(Boolean)
  if (urls.length !== count) throw new Error(`请按顺序粘贴 ${count} 张微信配图，目前有 ${urls.length} 张`)
  return urls.map(src => {
    let url: URL
    try { url = new URL(src) } catch { throw new Error('请粘贴完整的微信图片网址') }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port
      || !/(^|\.)(qpic\.cn|qlogo\.cn|weixin\.qq\.com)$/.test(url.hostname)) {
      throw new Error('请使用从公众号草稿中复制的微信图片链接')
    }
    url.protocol = 'https:'
    return url.href
  })
}

// Use only for element text. Attribute values are assigned by DOM APIs.
export function escapeText(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function textOf(node: Element) {
  if (node instanceof HTMLImageElement) return node.alt || node.title || '配图'
  const copy = node.cloneNode(true) as Element
  copy.querySelectorAll('annotation').forEach(item => item.remove())
  copy.querySelectorAll('img').forEach(img => img.replaceWith(img.alt || img.title || '配图'))
  return copy.textContent?.replace(/\s+/g, ' ').trim() || ''
}

export function articleHighlights(body: HTMLElement, title: string, skip: Set<Element>) {
  const sections: Card[] = []
  const paragraphs: Card[] = []
  let section = { heading: title, excerpt: '' }
  for (const node of body.children) {
    if (skip.has(node)) continue
    const text = textOf(node)
    if (!text) continue
    if (node.matches('h1,h2,h3,h4,h5,h6')) {
      section = { heading: text, excerpt: '' }
    } else {
      if (!section.excerpt) {
        section.excerpt = text
        sections.push(section)
      }
      paragraphs.push({ heading: section.heading, excerpt: text })
    }
  }
  const summary = Array.from(paragraphs[0]?.excerpt || title).slice(0, 120).join('')
  const cards = (sections.length > 1 ? sections : paragraphs).slice(0, 8)
  if (cards.length === 1) cards.unshift({ heading: '开篇', excerpt: title })
  return { cards, summary }
}

// SVG text has no automatic wrapping. Use a bounded, deterministic line width
// so the exported graphic stays legible without access to the author's fonts.
function lines(text: string, columns: number, rows: number) {
  const result = ['']
  let width = 0
  for (const char of text) {
    const size = /[\x20-\x7e]/.test(char) ? .6 : 1
    if (width + size > columns) {
      if (result.length >= rows) {
        const last = Array.from(result.pop() || '')
        result.push(last.slice(0, -2).join('') + '…')
        break
      }
      result.push('')
      width = 0
    }
    result[result.length - 1] += char
    width += size
  }
  return result.map(escapeText)
}

function tapCards(cards: Card[], accent: string, paper: string, ink: string, design?: ArticleDesign) {
  // As in Liquid UI Kit's WeChat edition, each visible group moves itself
  // away on tap. No script, event attributes, IDs or network calls are needed.
  const base = design
    ? `<rect x=".5" y=".5" width="359" height="197" rx="${design.imageRadius}" fill="${design.surface}" stroke="${design.divider}"/>
       <rect x="120" y="24" width="220" height="1" rx=".5" fill="${accent}"/>`
    : `<rect width="360" height="198" rx="17" fill="${paper}"/>
       <rect width="360" height="198" rx="17" fill="${accent}" fill-opacity=".08"/>`
  const frames = cards.map(({ heading, excerpt }, i) => `
    ${base}
    <text x="20" y="30" font-size="12" font-weight="600" fill="${accent}">导读　${String(i + 1).padStart(2, '0')} / ${String(cards.length).padStart(2, '0')}</text>
    <text x="20" y="64" font-size="19" font-weight="700" fill="${ink}">${lines(heading, 15, 1)[0]}</text>
    ${lines(excerpt, 20, 3).map((line, n) => `<text x="20" y="${94 + n * 23}" font-size="15" fill="${ink}">${line}</text>`).join('')}
    <rect x="20" y="171" width="150" height="3" rx="1.5" fill="${accent}" fill-opacity=".16"/>
    <rect x="20" y="171" width="${150 * (i + 1) / cards.length}" height="3" rx="1.5" fill="${accent}"/>`)
  const stack = frames.reverse().map((frame, index) => index === 0
    ? `<g>${frame}<text x="338" y="177" text-anchor="end" font-size="13" fill="${accent}">向下阅读 ↓</text></g>`
    : `<g style="cursor:pointer"><animateTransform attributeName="transform" type="translate" begin="click" restart="never" fill="freeze" from="0 0" to="380 0" dur=".16s"/>${frame}
      <text x="338" y="177" text-anchor="end" font-size="13" fill="${accent}">点按翻页 →</text>
      <rect width="360" height="198" fill="transparent" pointer-events="all"/></g>`).join('')
  return `<section style="margin:12px auto 24px;max-width:440px;line-height:0;overflow:hidden"><svg xmlns="http://www.w3.org/2000/svg" aria-label="点按翻页，浏览文章导读" viewBox="0 0 360 198" width="100%" overflow="hidden" style="display:block;width:100%;height:auto;font-family:${design?.family ?? '-apple-system,PingFang SC,sans-serif'};letter-spacing:0;user-select:none;overflow:hidden">${stack}</svg></section>`
}

function swipeCards(cards: Card[], accent: string, design?: ArticleDesign) {
  const items = cards.map(({ heading, excerpt }, i) => `
    <section style="display:inline-block;vertical-align:top;scroll-snap-align:start;white-space:normal;width:92%;padding:16px 18px;margin-right:8px;border:1px solid ${accent};border-radius:${design?.imageRadius ?? 16}px;box-sizing:border-box;line-height:${design?.lineHeight ?? 1.6};font-size:${design?.fontSize ?? 15}px;overflow-wrap:anywhere;${design ? 'background:' + design.surface : ''}">
      <p style="margin:0;color:${accent};font-size:12px">导读　${i + 1} / ${cards.length}　${i === cards.length - 1 ? '向下阅读 ↓' : '左右滑动 →'}</p>
      <p style="margin:9px 0;font-weight:700;font-size:18px">${lines(heading, 16, 1)[0]}</p>
      <p style="margin:0">${lines(excerpt, 20, 3).join('')}</p>
    </section>`).join('')
  return `<section tabindex="0" aria-label="左右滑动浏览文章导读" style="margin:12px auto 24px;max-width:440px;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;white-space:nowrap;line-height:0;font-size:0;-webkit-overflow-scrolling:touch">${items}</section>`
}

export function articleInteraction(cards: Card[], mode: Interaction, accent: string, paper: string, ink: string, design?: ArticleDesign) {
  if (!cards.length || mode === 'static') return ''
  return mode === 'tap' ? tapCards(cards, accent, paper, ink, design) : swipeCards(cards, accent, design)
}
