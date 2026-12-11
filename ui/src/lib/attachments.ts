export type Attachment = { name: string; text?: string; image?: string }
export const acceptedFiles = '.png,.jpg,.jpeg,.webp,.gif,.pdf,.docx,.pptx,.txt,.md,.markdown,.csv,.json,.tsv,.log'

async function readImage(file: File) {
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法解码图片')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    for (const quality of [.9, .75, .55, .4]) {
      const image = canvas.toDataURL('image/jpeg', quality)
      if (image.length < 1500000) return image
    }
    throw new Error('请缩小图片后重试')
  } finally { bitmap.close() }
}

async function readPDF(file: File) {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
  pdf.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdf.getDocument({ data: await file.arrayBuffer() })
  try {
    const doc = await task.promise
    let text = ''
    for (let i = 1; i <= doc.numPages && text.length <= 24000; i++) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      text += content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('') + '\n'
      page.cleanup()
    }
    return text
  } finally { await task.destroy() }
}

async function readOffice(file: File, slides: boolean) {
  const { unzipSync, strFromU8 } = await import('fflate')
  let total = 0
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter(entry) {
      if (slides ? !/^ppt\/slides\/slide\d+\.xml$/.test(entry.name) : entry.name !== 'word/document.xml') return false
      total += entry.originalSize
      if (total > 12 << 20) throw new Error('文档解压后过大')
      return true
    },
  })
  const parts = Object.keys(files).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  return parts.map(path => {
    const xml = new DOMParser().parseFromString(strFromU8(files[path]!), 'application/xml')
    return Array.from(xml.getElementsByTagNameNS('*', 'p'), p =>
      Array.from(p.getElementsByTagNameNS('*', 't'), t => t.textContent).join('')
    ).join('\n')
  }).join('\n\n')
}

export async function parseAttachment(file: File): Promise<Attachment> {
  const name = file.name
  if (file.size > 20 << 20) throw new Error('每个文件最大 20 MB')
  if (/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return { name, image: await readImage(file) }
  const ext = name.toLowerCase().split('.').pop()
  let text: string
  if (ext === 'pdf') text = await readPDF(file)
  else if (ext === 'docx' || ext === 'pptx') text = await readOffice(file, ext === 'pptx')
  else if (ext && /^(txt|md|markdown|csv|json|tsv|log)$/.test(ext)) text = await file.text()
  else throw new Error('支持图片、PDF、DOCX、PPTX、文本、Markdown、CSV 和 JSON')
  text = text.trim()
  if (!text || text.includes('\0')) throw new Error('未提取到有效文字，扫描件可改用图片上传')
  return { name, text: text.length > 24000 ? text.slice(0, 24000) + '\n…（已截断）' : text }
}
