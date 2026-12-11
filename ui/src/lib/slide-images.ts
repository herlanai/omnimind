import DOMPurify from 'dompurify'
import type { TokenizerAndRendererExtension } from 'marked'

const dataHeader = /^data:image\/(svg\+xml|png|jpeg|gif|webp)((?:;[^,;\s]+)*),/i
const svgNamespace = 'http://www.w3.org/2000/svg'

function normalizeImageData(source: string) {
  const header = dataHeader.exec(source)
  if (!header || source.length > 48000) return ''
  const [, type = '', attributes = ''] = header
  const payload = source.slice(header[0].length).trim()
  const base64 = /(?:^|;)base64(?:;|$)/i.test(attributes)
  const compact = payload.replace(/\s/g, '')
  if (type.toLowerCase() !== 'svg+xml') {
    return base64 && /^[A-Za-z0-9+/]+={0,2}$/.test(compact) ? `data:image/${type};base64,${compact}` : ''
  }

  try {
    const svg = base64
      ? new TextDecoder().decode(Uint8Array.from(atob(compact), (character) => character.charCodeAt(0)))
      : decodeURIComponent(payload)
    if (/<!DOCTYPE|<!ENTITY/i.test(svg)) return ''
    const markup = DOMPurify.sanitize(svg, {
      USE_PROFILES: { svg: true },
      FORBID_TAGS: ['style', 'image', 'use', 'a', 'foreignObject', 'animate', 'animateTransform', 'set'],
      FORBID_ATTR: ['style', 'href', 'xlink:href', 'xml:base'],
    })
    const root = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement
    if (root.localName !== 'svg' || (root.namespaceURI !== null && root.namespaceURI !== svgNamespace)) return ''
    if (!root.namespaceURI) root.setAttribute('xmlns', svgNamespace)
    for (const element of [root, ...root.querySelectorAll('*')]) {
      for (const attribute of Array.from(element.attributes)) {
        if (/url\s*\(/i.test(attribute.value) && !/^url\(#[\w.-]+\)$/i.test(attribute.value.trim())) {
          element.removeAttributeNode(attribute)
        }
      }
    }
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root))
  } catch {
    return ''
  }
}

// Models sometimes place the destination on the next line or leave spaces in
// the SVG data URL. Match it before CommonMark treats the source as prose.
export const embeddedSlideImage: TokenizerAndRendererExtension = {
  name: 'embeddedSlideImage',
  level: 'inline',
  start: (source) => source.indexOf('!['),
  tokenizer(source) {
    const opening = /^!\[([^\]\n]*)\][ \t]*(?:\n[ \t]*)?\([ \t]*<?(?=data:image\/)/i.exec(source)
    if (!opening) return
    const from = opening[0].length
    let end = from
    let depth = 0
    for (; end < source.length && source[end] !== '\n'; end++) {
      if (source[end] === ')') {
        if (depth === 0) break
        depth--
      } else if (source[end] === '(') depth++
    }
    const complete = source[end] === ')'
    const data = complete ? normalizeImageData(source.slice(from, end).trim().replace(/>$/, '')) : ''
    return { type: 'embeddedSlideImage', raw: source.slice(0, end + Number(complete)), alt: opening[1], data }
  },
  renderer(token) {
    if (token.data) {
      const image = document.createElement('img')
      image.setAttribute('src', token.data)
      image.alt = token.alt || '幻灯片图片'
      return image.outerHTML
    }
    const fallback = document.createElement('span')
    fallback.className = 'slide-image-unavailable'
    fallback.textContent = token.alt ? `图片暂不可预览（${token.alt}）` : '图片暂不可预览'
    return fallback.outerHTML
  },
}

export async function rasterizeSlideImage(source: string) {
  const local = /^\/generated-media\/[0-9a-f]{24}\.(?:png|jpeg|svg)$/.test(source)
  const data = local ? source : normalizeImageData(source)
  if (!data) return
  const image = new Image()
  image.src = data
  try {
    await image.decode()
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height) return
    if (!local && /^data:image\/(?:png|jpeg);/i.test(data)) return { data, width, height }

    const scale = Math.min(1200 / width, 750 / height, 2)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return { data: canvas.toDataURL('image/png'), width, height }
  } catch {
    return
  }
}

export async function importSlideImage(file: File, project?: string) {
  if (file.size > 20 << 20 || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    throw new Error('请选择 20 MB 以内的 PNG、JPEG、WebP 或 GIF 图片')
  }
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 1100 / bitmap.width, 800 / bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法读取图片')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    let data = canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png')
    if (data.length > 1370000) {
      data = canvas.toDataURL('image/jpeg', .88)
    }
    const { stagedRequest } = await import('./export')
    const content = data.split(',')[1]
    if (project) {
      const asset = await stagedRequest<{ url: string }>('media.add', { project, name: file.name, content })
      return asset.url
    }
    return await stagedRequest<string>('media.import', { content })
  } finally { bitmap.close() }
}
