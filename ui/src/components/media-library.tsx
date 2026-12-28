import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { addLocalMaterial, addRemoteMaterial, droppedImageURL, materialAdded, materialDrag, type Material } from '@/lib/media'
import { rpc } from '@/lib/studio'

export function MediaLibrary({ project, onChoose }: { project: string; onChoose?: (item: Material) => void }) {
  const [items, setItems] = useState<Material[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [url, setURL] = useState('')
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let current = true
    rpc<Material[]>('media.list', { project }).then((list) => { if (current) setItems(list) })
      .catch((error) => { if (current) setError(error.message) })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [project])

  useEffect(() => {
    function changed(event: Event) {
      const detail = (event as CustomEvent<{ project: string; item: Material }>).detail
      if (detail.project === project) setItems((items) => [detail.item, ...items.filter((old) => old.url !== detail.item.url)])
    }
    window.addEventListener(materialAdded, changed)
    return () => window.removeEventListener(materialAdded, changed)
  }, [project])

  async function add(files: File[], external = '') {
    if (busy || (!files.length && !external)) return
    setBusy(true)
    setError('')
    try {
      const added: Material[] = []
      for (const image of files) added.push(await addLocalMaterial(project, image))
      if (external) added.push(await addRemoteMaterial(project, external))
      setItems((current) => [...added, ...current.filter((item) => !added.some((img) => img.url === item.url))])
      setURL('')
      if (onChoose && added.length === 1 && added[0]) onChoose(added[0])
    } catch (error) {
      setError(error instanceof Error ? error.message : '图片导入失败')
      const updated = await rpc<Material[]>('media.list', { project }).catch(() => undefined)
      if (updated) setItems(updated)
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
    <div className="media-tools">
      <Button variant="outline" size="sm" disabled={busy || loading} onClick={() => file.current?.click()}><Upload size={15} />导入本地图片</Button>
      <input hidden multiple={!onChoose} ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg" aria-label="选择素材图片"
        onChange={(event) => void add(Array.from(event.currentTarget.files ?? []))} />
      <form onSubmit={(event) => { event.preventDefault(); void add([], url.trim()) }}>
        <Input aria-label="外部图片网址" placeholder="https://…" type="url" value={url} onChange={(event) => setURL(event.currentTarget.value)} />
        <Button variant="outline" size="sm" disabled={busy || loading || !url.trim()}><ImagePlus size={15} />从网址导入</Button>
      </form>
    </div>
    {busy && <p role="status">正在导入图片…</p>}
    {error && <p role="alert" className="editor-form-error">{error}</p>}
    {loading ? <p role="status">正在加载素材…</p> : items.length ? <div className="media-grid scrollbar" aria-label="项目图片">
      {items.map((item) => <Button variant="outline" size="sm" key={item.url} type="button" className="media-item" draggable title={item.name}
        aria-label={onChoose ? `插入 ${item.name}` : item.name} onDragStart={(event) => materialDrag(item, event.dataTransfer)}
        onClick={() => { if (onChoose) onChoose(item); else setURL('') }}>
        <img src={item.url} loading="lazy" alt="" draggable={false} /><span>{item.name}</span>
      </Button>)}
    </div> : <p className="media-empty">把图片拖到这里，或从本机和网址导入。</p>}
  </div>
}
