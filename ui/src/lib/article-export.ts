import DOMPurify from 'dompurify'
import { articleHighlights, articleInteraction, escapeText, wechatImages, type Interaction } from './article-interaction'
import { articleDesign, type ArticleDesign, type ArticleLayout } from './article-layout'
import { articleQuestions, questionHTML } from './article-questions'
import readerTemplate from './article-reader.html?raw'
import { markdownHTML } from './markdown'
import { rasterizeSlideImage } from './slide-images'
import { docTitle, themes, type Doc } from './studio'

const serif = 'Georgia,"Songti SC",serif'
const sans = '-apple-system,"PingFang SC",sans-serif'

export const articleLayouts = [
  { id: 'original', name: '跟随作品', accent: '', paper: '', font: serif, heading: '' },
  { id: 'forest', name: '松林随笔', accent: '28644F', paper: 'F6FAF6', font: serif, heading: 'border-left:4px solid;padding-left:12px' },
  { id: 'press', name: '黑白报刊', accent: '202020', paper: 'FFFFFF', font: serif, heading: 'border-top:3px double;border-bottom:1px solid;padding:8px 0' },
  { id: 'ocean', name: '深蓝观察', accent: '235698', paper: 'FFFFFF', font: sans, heading: 'border-bottom:2px solid;padding-bottom:8px' },
  { id: 'sunset', name: '橘色周刊', accent: 'B54A16', paper: 'FFF9F1', font: sans, heading: 'background:#FFE6CB;padding:9px 14px;border-radius:6px' },
  { id: 'orchid', name: '兰紫手记', accent: '72518C', paper: 'FCF9FF', font: serif, heading: 'text-align:center;letter-spacing:2px;border-bottom:1px dashed;padding-bottom:8px' },
  { id: 'mint', name: '薄荷清单', accent: '0E716F', paper: 'FFFFFF', font: sans, heading: 'border:1px solid;border-radius:20px;padding:6px 16px' },
  { id: 'red', name: '朱红专栏', accent: 'A42A37', paper: 'FFFAF9', font: serif, heading: 'text-align:center;letter-spacing:3px;border-top:2px solid;padding-top:10px' },
  { id: 'tech', name: '科技简报', accent: '3346A0', paper: 'F7F8FE', font: sans, heading: 'background:#E6EAFF;border-left:5px solid;padding:10px' },
  { id: 'book', name: '旧书页', accent: '81572D', paper: 'FBF4E5', font: serif, heading: 'text-align:center;font-weight:500;letter-spacing:4px' },
]

export type Publication = {
  mode: Interaction
  includeHeading: boolean
  wechatImages?: string[]
  aiLayout?: ArticleLayout
}

const original: Publication = { mode: 'static', includeHeading: true }

// An exported document runs outside the app. Keep only editorial markup and
// MathML, strip author-supplied styles and IDs before adding our own controls.
function articleBody(markdown: string) {
  const body = document.createElement('section')
  body.append(DOMPurify.sanitize(markdownHTML(markdown, false, true), {
    RETURN_DOM_FRAGMENT: true,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_TAGS: [
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'section', 'span', 'br', 'hr', 'strong', 'b', 'em', 'i',
      'u', 'del', 's', 'sup', 'sub', 'mark', 'code', 'pre', 'a', 'img', 'blockquote', 'ul', 'ol', 'li', 'input',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'figure', 'figcaption', 'math', 'semantics', 'annotation',
      'mrow', 'mi', 'mn', 'mo', 'mtext', 'mspace', 'ms', 'mfrac', 'msqrt', 'mroot', 'mstyle', 'merror',
      'mpadded', 'mphantom', 'mfenced', 'menclose', 'msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover',
      'mmultiscripts', 'mprescripts', 'none', 'mtable', 'mtr', 'mtd',
    ],
    ALLOWED_ATTR: [
      'src', 'alt', 'title', 'href', 'start', 'type', 'checked', 'colspan', 'rowspan', 'display', 'encoding',
      'mathvariant', 'mathsize', 'mathcolor', 'stretchy', 'fence', 'accent', 'accentunder', 'linethickness',
      'displaystyle', 'scriptlevel', 'columnalign', 'rowspacing', 'columnspacing', 'lspace', 'rspace',
    ],
  }))
  body.querySelectorAll('input').forEach(node => node.replaceWith(node.type === 'checkbox' ? (node.checked ? '☑ ' : '☐ ') : ''))
  body.querySelectorAll('[href]').forEach(node => {
    if (node.localName !== 'a' || !/^(https?:\/\/|mailto:)/i.test(node.getAttribute('href') || '')) node.removeAttribute('href')
  })
  body.querySelectorAll('img').forEach(img => {
    const src = img.getAttribute('src') || ''
    if (!/^(?:https?:\/\/|data:image\/(?:png|jpe?g|gif|webp|svg\+xml)[;,]|\/generated-media\/[a-f0-9]{24}\.(?:png|jpeg|svg)$|\/editorial-cover\.jpg$)/i.test(src)) {
      img.removeAttribute('src')
    }
  })
  return body
}

// Group only adjacent, image-only Markdown blocks. Keep each original img once
// (including its place in the binding order) and leave inline illustrations alone.
function groupPictures(body: HTMLElement, accent: string, design?: ArticleDesign) {
  let blocks: Element[] = []
  let count = 0
  function flush() {
    const images = blocks.flatMap(node => node.matches('img') ? [node as HTMLImageElement] : Array.from(node.querySelectorAll('img')))
    if (images.length > 1) {
      const gallery = document.createElement('section')
      gallery.dataset.photos = ''
      gallery.tabIndex = 0
      gallery.setAttribute('aria-label', '左右滑动浏览图片')
      gallery.style.cssText = 'display:block;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;white-space:nowrap;font-size:0;line-height:0;margin:20px auto;-webkit-overflow-scrolling:touch'
      blocks[0]!.before(gallery)
      for (const [i, image] of images.entries()) {
        const frame = document.createElement('section')
        frame.style.cssText = 'display:inline-block;vertical-align:top;scroll-snap-align:start;white-space:normal;width:100%;text-align:center;box-sizing:border-box'
        image.style.cssText = 'display:block;width:100%;height:230px;object-fit:contain;border-radius:12px;background:rgba(128,128,128,.06);margin:auto'
        if (design) {
          image.style.borderRadius = design.imageRadius + 'px'
          image.style.background = design.surface
        }
        const caption = document.createElement('p')
        caption.style.cssText = `font:13px/1.6 -apple-system,PingFang SC,sans-serif;color:${accent};margin:8px 0 0`
        caption.textContent = `${i + 1} / ${images.length}　${image.title || image.alt || '配图'}　${i + 1 === images.length ? '← 向右滑动' : '左右滑动 →'}`
        frame.append(image, caption)
        gallery.append(frame)
      }
      blocks.filter(node => !node.matches('img')).forEach(node => node.remove())
      count++
    }
    blocks = []
  }
  for (const node of Array.from(body.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) continue
    if (node instanceof HTMLElement && (node.matches('img') || (
      node.matches('p') && !node.textContent?.trim() && node.querySelector('img') && !node.querySelector(':not(img,br)')
    ))) blocks.push(node)
    else flush()
  }
  flush()
  return count
}

function styleArticle(root: HTMLElement, body: HTMLElement, title: HTMLElement, design: ArticleDesign) {
  const { ink, accent, surface, divider, fontSize, imageRadius, paragraphGap } = design
  root.style.fontFamily = design.family
  root.style.fontSize = fontSize + 'px'
  root.style.lineHeight = String(design.lineHeight)
  const centered = design.titleAlign === 'center'
  title.style.cssText = `color:${ink};text-align:${design.titleAlign};font-size:${fontSize + 11}px;line-height:1.4;letter-spacing:${centered ? '.06em' : '.015em'};font-weight:750;margin:0 0 .75em;padding:${centered ? '14px 0' : '0 0 14px'};border-bottom:2px solid ${accent}`
  if (centered) title.style.borderTop = '1px solid ' + divider
  const headingStyle = {
    line: `padding-bottom:.4em;border-bottom:2px solid ${accent}`,
    bar: `border-left:4px solid ${accent};padding-left:.65em`,
    panel: `background:${surface};border:1px solid ${divider};border-radius:10px;padding:.5em .8em`,
    center: `text-align:center;letter-spacing:.09em;padding:.5em 0;border-block:1px solid ${divider}`,
    plain: 'letter-spacing:.025em',
  }[design.heading]
  body.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6').forEach(node => {
    const major = node.matches('h1,h2')
    node.style.cssText = `color:${accent};font-size:${fontSize + (major ? 5 : 2)}px;line-height:1.5;font-weight:700;margin:1.6em 0 .8em;${major ? headingStyle : ''}`
  })
  body.querySelectorAll<HTMLElement>('p,ul,ol,pre,table').forEach(node => { node.style.marginBottom = paragraphGap + 'em' })
  const lead = Array.from(body.children).find(node => node.matches('p') && node.textContent?.trim() && !node.querySelector('img,math[display="block"]'))
  if (lead instanceof HTMLElement && design.lead !== 'plain') {
    lead.style.cssText = `margin:0 0 ${paragraphGap}em;font-size:${fontSize + 1}px;font-weight:550;` + (design.lead === 'panel'
      ? `color:${ink};padding:15px 17px;border-radius:12px;background:${surface};border:1px solid ${divider}`
      : `color:${accent};letter-spacing:.02em`)
  }
  const quoteStyle = {
    line: `color:${accent};border-left:3px solid ${accent};padding:4px 16px`,
    panel: `color:${ink};background:${surface};border-radius:12px;padding:15px 18px;border:1px solid ${divider}`,
    center: `color:${accent};text-align:center;margin-inline:auto;max-width:90%;padding:14px 0;border-top:1px solid ${divider};border-bottom:1px solid ${divider}`,
  }[design.quote]
  body.querySelectorAll('blockquote').forEach(quote => {
    quote.style.cssText = `margin:1.5em 0;font-size:${fontSize + 1}px;${quoteStyle}`
    if (quote.lastElementChild instanceof HTMLElement) quote.lastElementChild.style.marginBottom = '0'
  })
  root.querySelectorAll('img').forEach(img => { img.style.borderRadius = imageRadius + 'px' })
  body.querySelectorAll('hr').forEach(rule => { rule.style.cssText = `margin:2em auto;border:none;border-top:1px solid ${divider};width:60%` })
  body.querySelectorAll<HTMLElement>('th,td').forEach(cell => { cell.style.borderColor = divider })
  body.querySelectorAll<HTMLElement>('th,mark,pre').forEach(item => {
    item.style.background = surface
    item.style.color = item.matches('pre') ? ink : accent
  })
}

function articleSection(doc: Doc, layoutID: string, options: Publication) {
  const theme = themes.find(choice => choice.id === doc.theme) ?? themes[0]
  const layout = articleLayouts.find(item => item.id === layoutID) ?? articleLayouts[0]!
  const design = layoutID === 'ai' ? articleDesign(options.aiLayout) : undefined
  const accent = design?.accent ?? '#' + (layout.accent || theme.accent)
  const ink = design?.ink ?? (layout.paper ? '#303338' : '#' + theme.ink)
  const paper = design?.paper ?? '#' + (layout.paper || theme.background)
  const root = document.createElement('section')
  root.style.cssText = `font-family:${layout.font};font-size:16px;line-height:1.85;color:${ink};background-color:${paper};padding:20px;box-sizing:border-box;margin:0 auto;max-width:680px;overflow-wrap:break-word;`
  const title = document.createElement('h1')
  title.textContent = docTitle(doc)
  const heading = document.createElement('section')
  heading.append(title)
  if (options.includeHeading) root.append(heading)
  if (doc.cover) {
    const cover = document.createElement('img')
    cover.src = doc.cover
    cover.alt = '文章封面'
    heading.append(cover)
  }
  const body = articleBody(doc.body)
  const questions = articleQuestions(body)
  const { cards, summary } = articleHighlights(body, docTitle(doc), new Set(questions.map(q => q.quote)))
  root.append(body)
  root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6').forEach(element => {
    const size = element === title ? 24 : element.matches('h1,h2') ? 20 : 17
    element.style.cssText = `color:${accent};font-size:${size}px;line-height:1.45;margin:${element === title ? 0 : '1.5em'} 0 .8em;font-weight:700;${layout.heading}`
  })
  root.querySelectorAll<HTMLElement>('p,ul,ol,pre,table').forEach(element => {
    element.style.margin = '0 0 1.1em'
    if (element.matches('ul,ol')) {
      element.style.paddingLeft = '1.5em'
      element.style.listStyleType = element.matches('ol') ? 'decimal' : 'disc'
    }
    if (element.matches('p') && layout.id === 'book' && !element.querySelector('img')) element.style.textIndent = '2em'
  })
  root.querySelectorAll('blockquote').forEach(element => {
    element.style.cssText = `border-left:3px solid ${accent};padding:8px 14px;margin:1.4em 0;color:${accent};background:rgba(128,128,128,.07)`
    if (element.lastElementChild instanceof HTMLElement) element.lastElementChild.style.marginBottom = '0'
  })
  root.querySelectorAll<HTMLElement>('th,td').forEach(cell => { cell.style.cssText = 'border:1px solid #bbb;padding:6px 10px' })
  root.querySelectorAll('table').forEach(table => { table.style.borderCollapse = 'collapse' })
  root.querySelectorAll('pre').forEach(pre => { pre.style.cssText = 'white-space:pre-wrap;background:#f3f4f6;color:#273346;padding:14px;font-size:14px' })
  root.querySelectorAll<HTMLElement>('strong,a').forEach(element => { element.style.color = accent })
  root.querySelectorAll('img').forEach(img => {
    img.removeAttribute('srcset')
    img.removeAttribute('loading')
    img.removeAttribute('height')
    img.style.cssText = 'display:block;max-width:100%;height:auto;margin:16px auto;'
  })
  if (design) styleArticle(root, body, title, design)
  for (const { quote, question, answer } of questions) {
    const card = document.createElement('section')
    card.dataset.question = ''
    card.innerHTML = questionHTML(question, answer, options.mode, accent, paper, design)
    quote.replaceWith(card)
  }
  const galleries = options.mode === 'static' ? 0 : groupPictures(body, accent, design)
  const interaction = (mode: Interaction) => articleInteraction(cards, mode, accent, paper, ink, design)
  const strip = document.createElement('section')
  strip.innerHTML = interaction(options.mode)
  if (options.mode !== 'static') body.before(strip)
  return { root, body, strip, heading, interaction, summary, galleries, count: cards.length, questions, accent, paper, design }
}

export function articlePreview(doc: Doc, layoutID: string, options: Publication) {
  const { root, summary, count, galleries, questions } = articleSection(doc, layoutID, options)
  const pictures = Array.from(root.querySelectorAll('img'))
  const images = pictures.map(image => image.alt || '未命名')
  const linked = pictures.some(image => /^https?:\/\//i.test(image.getAttribute('src') || ''))
  // The in-app preview must not navigate the workbench to an external page.
  root.querySelectorAll('a').forEach(link => link.removeAttribute('href'))
  return { html: root.outerHTML, summary, count, images, linked, galleries, questions: questions.length }
}

async function inlineImage(src: string) {
  if (/^https?:\/\//i.test(src) || /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src)) return src
  if (src.endsWith('.svg') || /^data:image\/svg\+xml/i.test(src)) {
    const image = await rasterizeSlideImage(src)
    if (image) return image.data
  }
  if (!/^\/generated-media\/[a-f0-9]{24}\.(png|jpeg)$/.test(src) && src !== '/editorial-cover.jpg') {
    throw new Error('图片地址不可用')
  }
  const response = await fetch(src)
  if (!response.ok) throw new Error('素材不存在')
  const blob = await response.blob()
  if (!blob.size || !/^image\/(jpeg|png)$/.test(blob.type)) throw new Error('素材格式异常')
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function inlinePictures(root: HTMLElement, bindings?: string[]) {
  const images = root.querySelectorAll('img')
  if (bindings) {
    const urls = wechatImages(bindings.join('\n'), images.length)
    images.forEach((image, i) => { image.src = urls[i]! })
    return
  }
  const cache = new Map<string, string>()
  let total = 0
  for (const [index, img] of Array.from(images).entries()) {
    const src = img.getAttribute('src') || ''
    try {
      const data = cache.get(src) ?? await inlineImage(src)
      cache.set(src, data)
      img.src = data
      total += data.length
    } catch {
      throw new Error(`第 ${index + 1} 张图片「${img.alt || '未命名'}」读取失败，请重新插入`)
    }
    if (total > 46 << 20) throw new Error('图片总量过大，请压缩后再导出')
  }
}

export async function portableArticle(doc: Doc, layoutID: string, options = original) {
  const { root } = articleSection(doc, layoutID, options)
  root.querySelectorAll('[data-photos]').forEach(item => item.removeAttribute('data-photos'))
  root.querySelectorAll('[data-question]').forEach(item => item.removeAttribute('data-question'))
  await inlinePictures(root, options.wechatImages)
  return root.outerHTML
}

export async function standaloneArticle(doc: Doc, layoutID: string, options = original) {
  // The independent reading copy keeps the original images, even when the
  // publishing copy uses temporarily bound WeChat CDN addresses.
  const { root, heading, body, strip, interaction, summary, questions, accent, paper, design } = articleSection(doc, layoutID, { ...options, includeHeading: true })
  await inlinePictures(root)
  if (options.mode === 'static') {
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeText(docTitle(doc))}</title></head><body>${root.outerHTML}</body></html>`
  }
  heading.id = 'front'
  strip.id = 'strip'
  body.id = 'story'
  const sections = Array.from(body.querySelectorAll('h1,h2,h3,h4,h5,h6'), (h, i) => {
    h.id = 'chapter-' + i
    return `<option value="${h.id}">${escapeText(h.textContent || '')}</option>`
  })
  const slots: Record<string, string> = {
    title: escapeText(docTitle(doc)), article: root.outerHTML, summary: escapeText(summary),
    mode: options.mode, alternate: interaction(options.mode === 'tap' ? 'swipe' : 'tap'),
    questions: questions.map(({ question, answer }) =>
      '<template data-answers>' + (['tap', 'swipe', 'static'] as const).map(mode =>
        questionHTML(question, answer, mode, accent, paper, design)).join('') + '</template>').join(''),
    chapters: sections.join(''), include: options.includeHeading ? 'checked' : '',
    nonce: crypto.randomUUID().replaceAll('-', ''),
  }
  // One pass only: user-entered placeholders are never interpreted.
  return readerTemplate.replace(/\{\{(\w+)\}\}/g, (_, key: string) => slots[key] || '')
}
