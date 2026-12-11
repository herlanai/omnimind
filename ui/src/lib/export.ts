import { markdownHTML } from './markdown'
import { slideBodyHTML, slideTextRuns, slideTitleHTML } from './slide-markdown'
import { rasterizeSlideImage } from './slide-images'
import { slideElements } from './slide-layout'
import { docTitle, rpc, themes, type Doc } from './studio'

export function articleHTML(doc: Doc) {
  const theme = themes.find((choice) => choice.id === doc.theme) ?? themes[0]
  const root = document.createElement('section')
  root.style.cssText = `font-family:Georgia,"Songti SC",serif;font-size:16px;line-height:1.85;color:#${theme.ink};background-color:#${theme.background};padding:20px;margin:0 auto;max-width:680px;overflow-wrap:break-word;`
  const title = document.createElement('h1')
  title.textContent = docTitle(doc)
  root.append(title)
  const body = document.createElement('div')
  body.innerHTML = markdownHTML(doc.body, false, true)
  while (body.firstChild) root.append(body.firstChild)
  root.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((element) => {
    ;(element as HTMLElement).style.cssText = `color:#${theme.accent};line-height:1.4;margin:1.35em 0 .5em;font-weight:700;`
  })
  root.querySelectorAll('p,ul,ol,pre,table').forEach((element) => {
    ;(element as HTMLElement).style.margin = '0 0 1em'
  })
  root.querySelectorAll('blockquote').forEach((element) => {
    ;(element as HTMLElement).style.cssText = `border-left:3px solid #${theme.accent};padding:4px 0 4px 15px;margin:1.5em 0;color:#${theme.accent};`
  })
  root.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || ''
    if (!/^https?:\/\//i.test(src)) img.remove()
    else img.style.cssText = 'max-width:100%;height:auto;'
  })
  return root.outerHTML
}

export async function copyArticle(doc: Doc, desktop: boolean) {
  const content = articleHTML(doc)
  const plain = '# ' + docTitle(doc) + '\n\n' + doc.body
  if (desktop) return stagedRequest<boolean>('export.copy', { content, plain })
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('当前环境不支持富文本剪贴板')
  }
  await navigator.clipboard.write([new ClipboardItem({
    'text/html': new Blob([content], { type: 'text/html' }),
    'text/plain': new Blob([plain], { type: 'text/plain' }),
  })])
  return true
}

async function buildDeck(doc: Doc) {
  const { default: PptxGenJS } = await import('pptxgenjs')
  const file = new PptxGenJS()
  const theme = themes.find((choice) => choice.id === doc.theme) ?? themes[0]
  file.layout = 'LAYOUT_WIDE'
  file.title = docTitle(doc)
  file.author = 'OmniMind'
  if (!doc.slides.length) throw new Error('请先添加一张幻灯片')
  for (const [index, page] of doc.slides.entries()) {
    const slide = file.addSlide()
    const isCover = page.layout === 'cover'
    const isQuote = page.layout === 'quote'
    slide.background = { color: theme.background }
    slide.addShape(file.ShapeType.rect, { x: 0.78, y: 0.85, w: 0.55, h: 0.055, line: { transparency: 100 }, fill: { color: theme.accent } })
    for (const element of slideElements(page)) {
      const box = { x: element.x * .133333, y: element.y * .075, w: element.w * .133333, h: element.h * .075 }
      if (element.kind === 'rect' || element.kind === 'ellipse') {
        slide.addShape(element.kind === 'rect' ? file.ShapeType.rect : file.ShapeType.ellipse, {
          ...box, objectName: element.kind === 'rect' ? '矩形' : '椭圆', line: { transparency: 100 }, fill: { color: theme.accent },
        })
        continue
      }
      if (element.kind === 'image') {
        const image = await rasterizeSlideImage(element.value || '')
        if (image) {
          const scale = Math.min(box.w / image.width, box.h / image.height)
          const w = image.width * scale
          const h = image.height * scale
          slide.addImage({ data: image.data, x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h,
            altText: element.id.startsWith('embedded-') ? 'Codex 生成的图片' : '幻灯片图片' })
        }
        continue
      }
      const value = element.value || ''
      if (element.kind === 'title') {
        slide.addText(slideTextRuns(slideTitleHTML(value, true)), {
          ...box, margin: 0, fontFace: 'PingFang SC', fontSize: isCover ? 50 : 36, bold: true,
          color: theme.ink, fit: 'shrink', valign: 'top',
        })
        continue
      }
      const body = document.createElement('template')
      body.innerHTML = slideBodyHTML(value, true)
      const images = []
      for (const node of Array.from(body.content.querySelectorAll('img'))) {
        const image = await rasterizeSlideImage(node.getAttribute('src') || '')
        if (!image) continue
        images.push({ ...image, altText: node.alt })
        node.remove()
      }
      const hasText = Boolean(body.content.textContent?.trim() || body.content.querySelector('img[alt]:not([alt=""])'))
      const textHeight = hasText ? (images.length ? .38 * box.h : box.h) : 0
      if (hasText) {
        slide.addText(slideTextRuns(body.innerHTML), {
          ...box, h: textHeight, margin: 0, fontFace: 'PingFang SC', fontSize: element.kind === 'text' ? 22 : isQuote ? 30 : 24,
          color: element.kind === 'body' && (isCover || isQuote) ? theme.accent : theme.ink,
          valign: 'top', fit: 'shrink', italic: isQuote && element.kind === 'body',
        })
      }
      if (images.length) {
        const columns = Math.min(images.length, 3)
        const rows = Math.ceil(images.length / columns)
        const slotWidth = box.w / columns
        const slotHeight = (box.h - textHeight) / rows
        for (const [position, image] of images.entries()) {
          const scale = Math.min(slotWidth * .97 / image.width, slotHeight * .93 / image.height)
          const w = image.width * scale
          const h = image.height * scale
          const x = box.x + (position % columns) * slotWidth + (slotWidth - w) / 2
          const y = box.y + textHeight + Math.floor(position / columns) * slotHeight + (slotHeight - h) / 2
          slide.addImage({ data: image.data, altText: image.altText, x, y, w, h })
        }
      }
    }
    slide.addText(`${String(index + 1).padStart(2, '0')} / ${doc.slides.length}`, {
      x: 10.95, y: 6.75, w: 1.5, h: 0.25, align: 'right', margin: 0,
      fontSize: 11, color: theme.accent,
    })
  }
  return await file.write({ outputType: 'base64', compression: true }) as string
}

export async function exportDoc(doc: Doc, format: 'md' | 'html' | 'pptx', desktop: boolean) {
  const name = docTitle(doc)
  const content = format === 'pptx' ? await buildDeck(doc) : format === 'md'
    ? '# ' + name + '\n\n' + doc.body + '\n'
    : '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><body>' + articleHTML(doc) + '</body></html>'
  if (desktop) return stagedRequest<boolean>('export.save', { name, format, content })
  const data = format === 'pptx' ? Uint8Array.from(atob(content), (character) => character.charCodeAt(0)) : content
  const mime = format === 'pptx' ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    : format === 'html' ? 'text/html;charset=utf-8' : 'text/markdown;charset=utf-8'
  const url = URL.createObjectURL(new Blob([data], { type: mime }))
  const link = document.createElement('a')
  link.download = name + '.' + format
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}

export async function stagedRequest<T>(method: 'agent.run' | 'export.save' | 'export.copy' | 'media.import' | 'media.add', payload: object) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  if (bytes.length < 60000) return rpc<T>(method, payload)
  const transfer = crypto.randomUUID()
  for (let offset = 0; offset < bytes.length; offset += 36000) {
    const block = bytes.subarray(offset, offset + 36000)
    const content = btoa(String.fromCharCode(...block))
    await rpc('export.stage', { transfer, offset, content })
  }
  return rpc<T>(method, { transfer })
}
