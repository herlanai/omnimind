import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ImagePlus, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/liquid'
import { addLocalMaterial, addRemoteMaterial, droppedImageURL, materialAdded, materialDrag, type IndexedMaterial, type Material } from '@/lib/media'
import { rpc, type Kind } from '@/lib/studio'
import { MediaGallery } from './media-gallery'
import { MediaSearch } from './media-search'

const scopes = [{ value: 'project', label: '当前项目' }, { value: 'all', label: '全部素材' }]
type Results = { items: IndexedMaterial[]; pending: number; more: boolean; pageSize: number }

export function MediaLibrary({ project, onChoose, onInsert, target, refresh }: {
  project: string
  target?: Kind
  onChoose?: (item: Material) => void
  onInsert?: (item: Material) => void
  refresh?: number
}) {
  const panelId = useId()
  const [all, setAll] = useState(false)
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<Results>()
  const [error, setError] = useState('')
  const scope = all ? '' : project

  function search(value: string) {
    setQuery(value)
    setOffset(0)
  }

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let timer: number
    setError('')
    async function load() {
      try {
        const page = await rpc<Results>('media.search', { project: scope, query, offset }, signal)
        if (signal.aborted) return
        if (!page.items.length && offset) {
          setOffset(0)
          return
        }
        setResult(page)
        // Backfill and Vision run independently of the UI. Refresh active
        // results only while there are still images waiting to be indexed.
        if (page.pending) timer = window.setTimeout(load, 900)
      } catch (reason) {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : '无法加载素材')
      }
    }
    timer = window.setTimeout(load, query ? 120 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [scope, query, offset, revision, refresh])

  useEffect(() => {
    function changed(event: Event) {
      const detail = (event as CustomEvent<{ project: string }>).detail
      if (!scope || detail.project === scope) {
        search('')
        setRevision(value => value + 1)
      }
    }
    window.addEventListener(materialAdded, changed)
    return () => window.removeEventListener(materialAdded, changed)
  }, [scope])

  async function remove(item: Material, from: string) {
    await rpc<boolean>('media.delete', { project: from, url: item.url })
    setRevision(value => value + 1)
  }

  const items = result?.items ?? []
  const grid = !onChoose
    ? <MediaGallery items={items} project={project} onInsert={onInsert} onDelete={remove}
        insertLabel={target === 'slides' ? '插入 PPT' : '插入文章'} />
    : <div className="media-grid scrollbar" aria-label="项目图片">
      {items.map(item => <Button variant="outline" size="sm" key={item.url} type="button" className="media-item" draggable
        aria-label={`插入 ${item.name}`} onDragStart={event => materialDrag(item, event.dataTransfer)}
        onClick={() => onChoose(item)}>
        <img src={item.url} loading="lazy" alt="" draggable={false} />
      </Button>)}
    </div>

  function changePage(next: number) {
    setResult(undefined)
    setOffset(next)
  }

  const browser = <div className="media-browser">
    <SegmentedControl className="media-tabs" kind="tabs" panelId={panelId} aria-label="素材范围"
      value={all ? 'all' : 'project'} items={scopes} onValueChange={value => {
        if ((value === 'all') === all) return
        setAll(value === 'all')
        setResult(undefined)
        search('')
      }} />
    {scopes.map(({ value }, i) => <div key={value} role="tabpanel" id={panelId + '-' + i}
      aria-labelledby={panelId + '-tab-' + i} hidden={all !== (i === 1)}>
      {all === (i === 1) && <>
        <MediaSearch all={all} query={query} onChange={search} />
        {error ? <p role="alert" className="editor-form-error">{error}</p>
          : !result ? <p role="status">正在加载素材…</p> : <>
          {result.pending > 0 && <p role="status">正在索引图片，剩余 {result.pending} 张</p>}
          {items.length ? grid : <p className="media-empty" role="status">{query.trim()
            ? (result.pending ? '等待索引结果…' : '没有找到匹配的素材')
            : onChoose ? '暂无图片素材' : '拖入图片或点击「＋」导入'}</p>}
          {(result.more || offset > 0) && <div className="media-pages">
            <Button size="icon" variant="ghost" aria-label="上一页素材" disabled={!offset}
              onClick={() => changePage(Math.max(0, offset - result.pageSize))}><ChevronLeft size={15} /></Button>
            <span>{offset + 1} – {offset + items.length}</span>
            <Button size="icon" variant="ghost" aria-label="下一页素材" disabled={!result.more}
              onClick={() => changePage(offset + items.length)}><ChevronRight size={15} /></Button>
          </div>}
        </>}
      </>}
    </div>)}
  </div>

  if (!onChoose) return <div className="media-library">{browser}</div>

  return <MediaImport project={project} multiple={false} disabled={!result && !error} onImported={(items) => {
    if (items.length === 1 && items[0]) onChoose(items[0])
  }}>{browser}</MediaImport>
}

export function MediaImport({ project, multiple = true, disabled, onImported, children }: {
  project: string
  multiple?: boolean
  disabled?: boolean
  onImported: (items: Material[]) => void
  children?: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [url, setURL] = useState('')
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)

  async function add(files: File[], external = '') {
    if (disabled || busy || (!files.length && !external)) return
    setBusy(true)
    setError('')
    try {
      const added: Material[] = []
      for (const image of files) added.push(await addLocalMaterial(project, image))
      if (external) added.push(await addRemoteMaterial(project, external))
      setURL('')
      onImported(added)
    } catch (error) {
      setError(error instanceof Error ? error.message : '图片导入失败')
    } finally {
      setBusy(false)
      if (file.current) file.current.value = ''
    }
  }

  return <div className="modal-content media-library"
    onDragOver={(event) => {
      if (event.dataTransfer.types.includes('Files') || event.dataTransfer.types.includes('text/html')) event.preventDefault()
    }}
    onDrop={(event) => {
      const files = Array.from(event.dataTransfer.files).filter((file) => file.type.startsWith('image/'))
      const external = !files.length ? droppedImageURL(event.dataTransfer) : ''
      if (!files.length && !external) return
      event.preventDefault()
      event.stopPropagation()
      void add(files, external)
    }}>
    <div className={multiple ? 'media-tools media-import' : 'media-tools'}>
      <Button className="media-upload" variant="outline" size="sm" aria-label="导入本地图片" disabled={busy || disabled} onClick={() => file.current?.click()}>
        <Upload size={multiple ? 22 : 15} />导入本地图片
        {multiple && <small>支持多选，也可以直接拖入图片</small>}
      </Button>
      <input hidden multiple={multiple} ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg" aria-label="选择素材图片"
        onChange={(event) => void add(Array.from(event.currentTarget.files ?? []))} />
      <form onSubmit={(event) => { event.preventDefault(); void add([], url.trim()) }}>
        <Input aria-label="外部图片网址" placeholder={multiple ? '粘贴图片网址' : 'https://…'} type="url" value={url} onChange={(event) => setURL(event.currentTarget.value)} />
        <Button type="submit" variant="outline" size="sm" disabled={busy || disabled || !url.trim()}><ImagePlus size={15} />从网址导入</Button>
      </form>
    </div>
    {busy && <p role="status">正在导入图片…</p>}
    {error && <p role="alert" className="editor-form-error">{error}</p>}
    {children}
  </div>
}
