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

function articleSection(doc: Doc, layoutID: string) {
  const theme = themes.find(choice => choice.id === doc.theme) ?? themes[0]
  const layout = articleLayouts.find(item => item.id === layoutID) ?? articleLayouts[0]!
  const accent = '#' + (layout.accent || theme.accent)
  const ink = layout.paper ? '#303338' : '#' + theme.ink
  const root = document.createElement('section')
  root.style.cssText = `font-family:${layout.font};font-size:16px;line-height:1.85;color:${ink};background-color:#${layout.paper || theme.background};padding:20px;margin:0 auto;max-width:680px;overflow-wrap:break-word;`
  const title = document.createElement('h1')
  title.textContent = docTitle(doc)
  root.append(title)
  if (doc.cover) {
    const cover = document.createElement('img')
    cover.src = doc.cover
    cover.alt = '文章封面'
    root.append(cover)
  }
  const body = document.createElement('div')
  body.innerHTML = markdownHTML(doc.body, false, true)
  root.append(...Array.from(body.childNodes))
  root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6').forEach(element => {
    const size = element === title ? 24 : element.matches('h1,h2') ? 20 : 17
    element.style.cssText = `color:${accent};font-size:${size}px;line-height:1.45;margin:${element === title ? 0 : '1.5em'} 0 .8em;font-weight:700;${layout.heading}`
  })
  root.querySelectorAll<HTMLElement>('p,ul,ol,pre,table').forEach(element => {
    element.style.margin = '0 0 1.1em'
    if (element.matches('ul,ol')) element.style.paddingLeft = '1.5em'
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
  return root
}

export function articleHTML(doc: Doc, layoutID: string) {
  return articleSection(doc, layoutID).outerHTML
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

export async function portableArticle(doc: Doc, layoutID: string) {
  const root = articleSection(doc, layoutID)
  const cache = new Map<string, string>()
  let total = 0
  for (const [index, img] of Array.from(root.querySelectorAll('img')).entries()) {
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
  return root.outerHTML
}
