import { rpc } from './studio'
import { stagedRequest } from './export'
import { importSlideImage } from './slide-images'

export type Material = { url: string; name: string }

export const materialAdded = 'omnimind-material-added'

function announce(project: string, item: Material) {
  window.dispatchEvent(new CustomEvent(materialAdded, { detail: { project, item } }))
  return item
}

export async function addRemoteMaterial(project: string, url: string) {
  return announce(project, await rpc<Material>('media.add', { project, url }))
}

export async function addLocalMaterial(project: string, file: File): Promise<Material> {
  if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
    if (file.size > 1024 * 1024) throw new Error('SVG 图片须小于 1 MB')
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = reject
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
      reader.readAsDataURL(file)
    })
    return announce(project, await stagedRequest<Material>('media.add', { project, name: file.name, content: data }))
  }
  return announce(project, { url: await importSlideImage(file, project), name: file.name })
}

export function materialDrag(item: Material, transfer: DataTransfer) {
  transfer.effectAllowed = 'copy'
  transfer.setData('application/x-omnimind-material', JSON.stringify(item))
  transfer.setData('text/uri-list', new URL(item.url, location.origin).href)
}

export function droppedMaterial(transfer: DataTransfer): Material | undefined {
  const payload = transfer.getData('application/x-omnimind-material')
  if (!payload) return
  try {
    const item = JSON.parse(payload) as Material
    if (/^\/generated-media\/[a-f0-9]{24}\.(png|jpeg|svg)$/.test(item.url) && typeof item.name === 'string') return item
  } catch { /* Ignore foreign drag data. */ }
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
