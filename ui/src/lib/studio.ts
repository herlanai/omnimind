export type Theme = 'editorial' | 'paper' | 'ink'
export type Kind = 'article' | 'slides'
export type SlideElement = {
  id: string
  kind: 'title' | 'body' | 'text' | 'rect' | 'ellipse' | 'image'
  x: number
  y: number
  w: number
  h: number
  value?: string
}
export type Slide = { title: string; body: string; layout: 'cover' | 'list' | 'quote'; elements?: SlideElement[] }
export type Message = {
  id: string
  role: 'user' | 'assistant'
  text: string
  agent?: string
  model?: string
  effort?: string
  proposal?: string
  base?: string
  target?: 'article' | 'selection' | 'slide' | 'deck'
  slide: number
  status?: 'pending' | 'applied' | 'dismissed' | 'error' | 'stopped'
}
export type Doc = {
  id: string
  kind: Kind
  title: string
  body: string
  cover: string
  theme: Theme
  slides: Slide[]
  messages: Message[]
  updated: string
}
export type Project = { id: string; name: string; documents: Doc[] }
type KeySource = 'saved' | 'env' | ''
export type AISettings = {
  model: string
  baseURL: string
  effort?: string
  keySource: KeySource
  imageModel: string
  imageEndpoint: string
  imageKeySource: KeySource
  warning?: string
}
export type Workbench = { projects: Project[]; ai: AISettings; desktop: boolean; topInset: number; sidebarOffset: number }

export const themes = [
  { id: 'editorial', name: '赤陶', description: '温润纸色与赤陶红', background: 'FFF5EA', ink: '2B211E', accent: '9E4934' },
  { id: 'paper', name: '素笺', description: '白纸与深绿', background: 'FFFFFF', ink: '202624', accent: '3F6757' },
  { id: 'ink', name: '暮蓝', description: '深蓝底与暖金', background: '1E2534', ink: 'F3F0E9', accent: 'E9B776' },
] as const

export async function rpc<T>(method: string, params: object = {}, signal?: AbortSignal): Promise<T> {
  const id = crypto.randomUUID()
  const response = await fetch('/omniweb/v1/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ v: 1, id, method, params }),
    signal,
  })
  if (!response.ok) throw new Error('无法连接本地工作区')
  const message = await response.json()
  if (message.id !== id || message.v !== 1) throw new Error('本地服务返回了无效响应')
  if (message.error) {
    if (message.error.code === 'too_large') throw new Error('内容超出单次保存上限，请缩短正文或拆分作品')
    throw new Error(message.error.message || '本地服务请求失败')
  }
  if (message.result.error) throw new Error(message.result.error)
  return message.result.value as T
}

type Draft = { project: string; doc: Doc }
type SaveState = (state: 'saving' | 'saved' | 'error', error?: unknown) => void

export class DraftQueue {
  private drafts = new Map<string, Draft>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private inFlight = new Map<string, Promise<void>>()

  constructor(private onSave: (id: string, ...state: Parameters<SaveState>) => void) {}

  queue(project: string, doc: Doc) {
    this.drafts.set(doc.id, { project, doc })
    this.onSave(doc.id, 'saving')
    clearTimeout(this.timers.get(doc.id))
    this.timers.set(doc.id, setTimeout(() => { void this.flush(doc.id).catch(() => {}) }, 360))
  }

  async remove(project: string, id: string) {
    // Stop this draft's debounce while the deletion is pending. A failed
    // autosave must not prevent the author from deleting the work.
    const draft = this.drafts.get(id)
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    this.drafts.delete(id)
    await this.inFlight.get(id)?.catch(() => {})
    try {
      if (!await rpc<boolean>('document.delete', { project, id })) throw new Error('找不到要删除的作品')
    } catch (error) {
      if (draft && !this.drafts.has(id)) this.queue(draft.project, draft.doc)
      throw error
    }
  }

  async flush(id: string): Promise<void> {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    const running = this.inFlight.get(id)
    if (running) {
      await running
      return this.flush(id)
    }
    const draft = this.drafts.get(id)
    if (!draft) return
    const { title, body, cover, theme, slides } = draft.doc
    const save = rpc('document.save', { project: draft.project, id, title, body, cover, theme, slides })
      .then(() => {
        if (this.drafts.get(id) === draft) {
          this.drafts.delete(id)
          this.onSave(id, 'saved')
        }
      })
      .catch((error) => { this.onSave(id, 'error', error); throw error })
      .finally(() => this.inFlight.delete(id))
    this.inFlight.set(id, save)
    await save
    if (this.drafts.get(id) !== undefined) await this.flush(id)
  }
}

export function docTitle(doc: Doc) {
  return doc.title.trim() || (doc.kind === 'article' ? '未命名文章' : '未命名演示')
}
