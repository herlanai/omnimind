import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ImagePlus, Info, Scan, Trash2, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, Select } from '@/components/ui/liquid'
import { materialDrag, type IndexedMaterial, type Material } from '@/lib/media'
import { rpc } from '@/lib/studio'
import { swatches } from './media-search'
import { Dialog } from './dialog'
import './media-gallery.css'

type GalleryProps = {
  project: string
  items: IndexedMaterial[]
  insertLabel: string
  onInsert?: (item: Material) => void
  onDelete: (item: Material, project: string) => Promise<void>
}

export function MediaGallery({ items, project, insertLabel, onInsert, onDelete }: GalleryProps) {
  const [menu, setMenu] = useState('')
  const [preview, setPreview] = useState<IndexedMaterial>()
  const [removing, setRemoving] = useState<IndexedMaterial>()
  const pending = useRef<number | undefined>(undefined)

  // Opening a modal on the first click would swallow the second click.
  // Cancel the pending preview as soon as another gesture begins.
  useEffect(() => {
    function cancel() { window.clearTimeout(pending.current) }
    document.addEventListener('pointerdown', cancel, true)
    document.addEventListener('keydown', cancel, true)
    window.addEventListener('blur', cancel)
    return () => {
      cancel()
      document.removeEventListener('pointerdown', cancel, true)
      document.removeEventListener('keydown', cancel, true)
      window.removeEventListener('blur', cancel)
    }
  }, [])

  return <>
    <div className="media-grid scrollbar" aria-label="项目图片" onScroll={() => {
      window.clearTimeout(pending.current)
      setMenu('')
    }}>
      {items.map(item => <DropdownMenu key={item.url} className="media-menu" align="start"
        open={menu === item.url} onOpenChange={open => setMenu(old => open ? item.url : old === item.url ? '' : old)}
        aria-label="图片操作"
        trigger={<img src={item.url} loading="lazy" alt="" draggable={false} />}
        triggerProps={{
          className: 'media-item', size: 'sm', draggable: true, 'aria-label': item.name,
          title: onInsert ? `拖动到编辑区，或双击${insertLabel}` : '查看大图',
          onDragStart: event => {
            window.clearTimeout(pending.current)
            setMenu('')
            materialDrag(item, event.dataTransfer)
          },
          onContextMenu: event => {
            event.preventDefault()
            window.clearTimeout(pending.current)
            setMenu(item.url)
          },
          onKeyDown: event => {
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
              event.preventDefault()
              setMenu(item.url)
            }
          },
          onClick: event => {
            event.preventDefault()
            setMenu('')
            if (event.detail === 0) setPreview(item)
            else if (event.detail === 1) pending.current = window.setTimeout(() => setPreview(item), 320)
          },
          onDoubleClick: event => {
            event.preventDefault()
            window.clearTimeout(pending.current)
            if (onInsert) onInsert(item)
            else setPreview(item)
          },
        }}
        items={[
          { label: '查看大图', icon: <Scan size={15} />, onSelect: () => setPreview(item) },
          { label: insertLabel, icon: <ImagePlus size={15} />, disabled: !onInsert, onSelect: () => onInsert?.(item) },
          { label: '删除', icon: <Trash2 size={15} />, onSelect: () => setRemoving(item) },
        ]} />)}
    </div>
    {preview && <ImagePreview items={items} item={items.find(image => image.url === preview.url) ?? preview} onChange={setPreview} onClose={() => setPreview(undefined)}
      insertLabel={insertLabel} onInsert={onInsert} />}
    {removing && <RemoveMaterial project={project} item={removing} onClose={() => setRemoving(undefined)} onDelete={onDelete} />}
  </>
}

function ImagePreview({ items, item, onChange, onClose, onInsert, insertLabel }: Pick<GalleryProps, 'items' | 'onInsert' | 'insertLabel'> & {
  item: IndexedMaterial
  onChange: (item: IndexedMaterial) => void
  onClose: () => void
}) {
  const [details, setDetails] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const [failed, setFailed] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const index = items.findIndex(image => image.url === item.url)

  useLayoutEffect(() => {
    const view = stage.current
    if (zoomed && view) view.scrollTo((view.scrollWidth - view.clientWidth) / 2, (view.scrollHeight - view.clientHeight) / 2)
  }, [zoomed, details])

  function step(delta: number) {
    const next = items[index + delta]
    if (!next) return
    setZoomed(false)
    setFailed(false)
    onChange(next)
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.stopPropagation()
      event.preventDefault()
      step(event.key === 'ArrowLeft' ? -1 : 1)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [items, index, onChange])

  return <Dialog title="预览图片" onClose={onClose}>
    <div className="media-viewer">
      <div className="media-viewer-body">
        <div ref={stage} className="media-stage scrollbar" key={item.url}>
          {failed ? <p role="alert">无法加载这张图片</p> :
            <button className={zoomed ? 'zoomed' : ''} type="button" aria-label={zoomed ? '适应窗口' : '放大图片'}
              onClick={() => setZoomed(value => !value)}>
              <img src={item.url} alt={item.name} draggable={false} onError={() => setFailed(true)} />
            </button>}
        </div>
        {details && <MediaDetails key={item.url} item={item} />}
      </div>
      <div className="media-viewer-bar">
        <Button size="icon" variant="ghost" aria-label="上一张" disabled={index <= 0} onClick={() => step(-1)}><ChevronLeft size={17} /></Button>
        <span aria-live="polite">{index + 1} / {items.length}</span>
        <Button size="icon" variant="ghost" aria-label="下一张" disabled={index >= items.length - 1} onClick={() => step(1)}><ChevronRight size={17} /></Button>
        <span className="media-dimensions">{describeImage(item)}</span>
        <Button size="icon" variant="ghost" aria-label="图片信息" aria-pressed={details} title="图片信息与识别文字"
          onClick={() => setDetails(value => !value)}><Info size={16} /></Button>
        <Button size="icon" variant="ghost" disabled={failed} aria-label="切换缩放" title={zoomed ? '适应窗口' : '放大图片'}
          onClick={() => setZoomed(value => !value)}>{zoomed ? <ZoomOut size={16} /> : <ZoomIn size={16} />}</Button>
        <Button size="sm" disabled={!onInsert || failed} title={onInsert ? undefined : '请先打开可编辑的作品'}
          onClick={() => { onClose(); onInsert?.(item) }}><ImagePlus size={15} />{insertLabel}</Button>
      </div>
    </div>
  </Dialog>
}

function describeImage(item: IndexedMaterial) {
  if (item.state === 'pending') return '正在索引…'
  const size = item.width && item.height ? item.width + ' × ' + item.height : ''
  return [item.format, size].filter(Boolean).join(' · ')
}

function MediaDetails({ item }: { item: IndexedMaterial }) {
  const [text, setText] = useState<string>()
  useEffect(() => {
    if (item.state !== 'ready') return
    const controller = new AbortController()
    rpc<string>('media.text', { url: item.url }, controller.signal).then(setText)
      .catch(() => { if (!controller.signal.aborted) setText('无法读取识别结果') })
    return () => controller.abort()
  }, [item.url, item.state])

  return <aside className="media-details scrollbar" aria-label="图片详情">
    <strong>{item.name}</strong>
    <h4>所属项目</h4>
    <p>{item.sources.map(source => source.projectName).join('、')}</p>
    {!!item.colors.length && <>
      <h4>主要颜色</h4>
      <div>{item.colors.map(color => <span key={color}><i style={{ background: swatches[color] }} />{color}</span>)}</div>
    </>}
    <h4>图片文字</h4>
    <p>{item.state === 'pending' ? '正在索引…' : item.state === 'failed' ? '无法读取图片'
      : item.state === 'partial' ? '文字识别暂不可用，将在下次启动时重试'
      : text === undefined ? '读取中…' : text || '未识别到文字'}</p>
  </aside>
}

function RemoveMaterial({ item, project, onClose, onDelete }: Pick<GalleryProps, 'onDelete' | 'project'> & {
  item: IndexedMaterial
  onClose: () => void
}) {
  const [from, setFrom] = useState(() => item.sources.find(s => s.project === project)?.project ?? item.sources[0]!.project)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function remove() {
    setBusy(true)
    try {
      await onDelete(item, from)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '删除失败，请重试')
      setBusy(false)
    }
  }
  return <Dialog title="删除素材" onClose={() => { if (!busy) onClose() }}>
    <div className="modal-content remove-material">
      <img src={item.url} alt="" />
      <div>
        <strong>{item.sources.length > 1 ? '从哪个项目中删除这张图片？' : `从「${item.sources[0]!.projectName}」中删除这张图片？`}</strong>
        {item.sources.length > 1 && <Select aria-label="移除素材的项目" value={from} disabled={busy} onChange={e => setFrom(e.target.value)}>
          {item.sources.map(source => <option key={source.project} value={source.project}>{source.projectName}</option>)}
        </Select>}
        <p>其他项目、已插入作品和历史版本的图片将保留。</p>
      </div>
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button variant="outline" disabled={busy} onClick={onClose}>取消</Button>
        <Button disabled={busy} onClick={remove}>{busy ? '正在删除…' : '删除'}</Button>
      </footer>
    </div>
  </Dialog>
}
