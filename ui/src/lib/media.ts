import { rpc } from './studio'
import { stagedRequest } from './export'

export type Material = { url: string; name: string; width?: number; height?: number }

export type IndexedMaterial = Material & {
  sources: { project: string; projectName: string; name: string }[]
  width: number
  height: number
  format: string
  colors: string[]
  state: 'pending' | 'ready' | 'partial' | 'failed'
}

export const materialAdded = 'omnimind-material-added'

function announce(project: string, item: Material) {
  window.dispatchEvent(new CustomEvent(materialAdded, { detail: { project, item } }))
  return item
}

export async function addRemoteMaterial(project: string, url: string) {
  return announce(project, await rpc<Material>('media.add', { project, url }))
}

export async function addLocalMaterial(project: string, file: File): Promise<Material> {
  const svg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')
  if (svg && file.size > 1024 * 1024) throw new Error('SVG 图片须小于 1 MB')
  if (!svg && (file.size > 20 << 20 || !/^image\/(png|jpeg|webp|gif)$/.test(file.type))) {
    throw new Error('请选择 20 MB 以内的 PNG、JPEG、WebP 或 GIF 图片')
  }
  // Send the source bytes. Downsampling to the slide canvas here loses the
  // original dimensions and makes small text unreadable to the local indexer.
  const content = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
    reader.readAsDataURL(file)
  })
  return announce(project, await stagedRequest<Material>('media.add', { project, name: file.name, content }))
}

const materialType = 'application/x-omnimind-material'
// WebKit can hide custom types until drop. Keep a same-window fallback that
// expires with this drag, without putting URLs in arbitrary text fields.
let dragging: Material | undefined

export function materialDrag({ url, name, width, height }: Material, transfer: DataTransfer) {
  const material = { url, name, width, height }
  dragging = material
  window.addEventListener('dragend', () => { dragging = undefined }, { once: true, capture: true })
  transfer.effectAllowed = 'copy'
  transfer.setData(materialType, JSON.stringify(material))
  transfer.setData('text/uri-list', new URL(url, document.baseURI).href)
}

export function hasMaterial(transfer: DataTransfer) {
  return transfer.types.includes(materialType) || (!!dragging && transfer.types.includes('text/uri-list'))
}

export function droppedMaterial(transfer: DataTransfer): Material | undefined {
  const payload = transfer.getData(materialType)
  if (!payload) return dragging
  try {
    const item = JSON.parse(payload) as Material
    if (typeof item.url !== 'string' || !/^\/generated-media\/[a-f0-9]{24}\.(png|jpeg|svg)$/.test(item.url) || typeof item.name !== 'string') return
    const { url, name, width, height } = item
    return width && height && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
      ? { url, name, width, height } : { url, name }
  } catch { /* Ignore foreign drag data. */ }
}

// Both Tiptap and slide Markdown use a literal, single-line image label.
export function materialAlt(item: Material) {
  return item.name.replace(/[\r\n]+/g, ' ').replaceAll('[', '［').replaceAll(']', '］').replaceAll('\\', '＼')
}

export function materialMarkdown(item: Material) {
  return `![${materialAlt(item)}](${item.url})`
}

export function insertMaterialMarkdown(field: HTMLTextAreaElement, item: Material, position: number, onChange: (value: string) => void) {
  const left = field.value.slice(0, position)
  const right = field.value.slice(position)
  const before = !left || left.endsWith('\n\n') ? '' : left.endsWith('\n') ? '\n' : '\n\n'
  const after = right.startsWith('\n\n') ? '' : right.startsWith('\n') ? '\n' : '\n\n'
  const markdown = left + before + materialMarkdown(item) + after
  onChange(markdown + right)
  requestAnimationFrame(() => {
    if (!field.isConnected || field.readOnly || field.value !== markdown + right) return
    field.focus()
    field.setSelectionRange(markdown.length, markdown.length)
  })
}

// Textarea contents live in the browser's shadow tree. Hit-test a temporary
// text node with identical wrapping, padding and scroll offsets in WebKit too.
export function textareaPositionAtPoint(field: HTMLTextAreaElement, clientX: number, clientY: number) {
  const box = field.getBoundingClientRect()
  if (clientY < box.top) return 0
  if (clientY > box.bottom || !field.value) return field.value.length
  const mirror = document.createElement('div')
  const css = getComputedStyle(field)
  for (const key of ['font', 'line-height', 'letter-spacing', 'word-spacing', 'text-indent', 'text-align',
    'direction', 'white-space', 'overflow-wrap', 'word-break', 'tab-size', 'padding']) {
    mirror.style.setProperty(key, css.getPropertyValue(key))
  }
  Object.assign(mirror.style, {
    position: 'fixed', zIndex: '2147483647', opacity: '0', overflow: 'hidden', boxSizing: 'border-box',
    left: box.left + field.clientLeft + 'px', top: box.top + field.clientTop + 'px',
    width: field.clientWidth + 'px', height: field.clientHeight + 'px', userSelect: 'text',
  })
  const text = document.createTextNode(field.value + '\u200b')
  mirror.append(text)
  document.body.append(mirror)
  try {
    mirror.scrollTop = field.scrollTop
    mirror.scrollLeft = field.scrollLeft
    const x = Math.max(box.left + 2, Math.min(box.left + field.clientWidth - 1, clientX))
    const caret = document.caretPositionFromPoint?.(x, clientY)
    if (caret?.offsetNode === text) return Math.min(caret.offset, field.value.length)
    const range = document.caretRangeFromPoint?.(x, clientY)
    if (range?.startContainer === text) return Math.min(range.startOffset, field.value.length)
    return field.selectionEnd
  } finally {
    mirror.remove()
  }
}

export function droppedImageURL(transfer: DataTransfer) {
  const markup = transfer.getData('text/html')
  if (!markup) return ''
  const html = document.createElement('template')
  html.innerHTML = markup
  const src = html.content.querySelector('img')?.getAttribute('src') || ''
  if (/^https?:\/\/\S+$/i.test(src)) return src
  const url = transfer.getData('text/uri-list').split('\n').find((line) => /^https?:\/\//i.test(line))?.trim() || ''
  return /\.(?:png|jpe?g|webp|gif|svg)(?:[?#]|$)/i.test(url) ? url : ''
}
