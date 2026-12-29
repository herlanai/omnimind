import { Select } from '@/components/ui/liquid'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { ArrowLeft, ArrowRight, Check, Circle, CodeXml, Copy, ImagePlus, Maximize, Plus, Presentation, Square, Trash2, Type } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { type Doc, type Slide, type SlideElement } from '@/lib/studio'
import { slideTitleHTML } from '@/lib/slide-markdown'
import { deleteSlideElement, moveSlideElement, slideElements } from '@/lib/slide-layout'
import type { Material } from '@/lib/media'
import { Dialog } from './dialog'
import { MediaLibrary } from './media-library'
import { SlideCanvas, type SlideEditorHandle } from './slide-canvas'
export { SlideCanvas, type SlideEditorHandle }

type Props = {
  ref?: Ref<SlideEditorHandle>
  doc: Doc
  project: string
  index: number
  preview: boolean
  locked: boolean
  onChange: (patch: Partial<Doc>) => void
  onIndex: (index: number) => void
  onPresent: () => void
}

export function SlideEditor({ ref, doc, project, index, preview, locked, onChange, onIndex, onPresent }: Props) {
  const [editingPage, setEditingPage] = useState<number>()
  const [selected, setSelected] = useState('')
  // Deleting a non-final page replaces the canvas without changing its index.
  const [pageGeneration, setPageGeneration] = useState(0)
  const canvas = useRef<SlideEditorHandle>(null)
  const [picker, setPicker] = useState<AbortController>()
  // An upload can finish after the dialog has closed or its slide was replaced.
  useEffect(() => () => picker?.abort(), [picker])
  useEffect(() => { setSelected(''); setPicker(undefined) }, [index, preview, locked, pageGeneration])
  useImperativeHandle(ref, () => ({
    insertImage: item => !preview && !locked && !picker && !!canvas.current?.insertImage(item),
  }))
  const editing = editingPage === index && !preview && !locked
  const slides = doc.slides
  useEffect(() => {
    if (locked || preview) setEditingPage(undefined)
  }, [locked, preview])
  const slide: Slide = slides[index] ?? slides[0] ?? { title: '', body: '', layout: 'cover' }
  useEffect(() => {
    if (!preview || locked) return
    function keys(event: KeyboardEvent) {
      if (event.key === 'ArrowRight') onIndex(Math.min(index + 1, slides.length - 1))
      if (event.key === 'ArrowLeft') onIndex(Math.max(index - 1, 0))
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [slides.length, index, preview, locked, onIndex])

  function change(patch: Partial<Slide>) {
    onChange({ slides: slides.map((item, i) => i === index ? { ...item, ...patch } : item) })
  }

  function add(duplicate = false) {
    const page: Slide = duplicate ? { ...slide } : { title: '新幻灯片', body: '', layout: 'list' }
    onChange({ slides: [...slides.slice(0, index + 1), page, ...slides.slice(index + 1)] })
    setEditingPage(undefined)
    onIndex(index + 1)
  }

  function insert(kind: 'text' | 'rect' | 'ellipse', value?: string) {
    if ((slide.elements?.length ?? 0) >= 48) return
    const id = crypto.randomUUID()
    const offset = ((slide.elements?.length ?? 0) % 5) * 3
    const element: SlideElement = {
      id, kind, x: 30 + offset, y: 32 + offset, w: 27, h: kind === 'text' ? 14 : 20, value,
    }
    change(moveSlideElement(slide, element))
    setSelected(id)
  }

  async function chooseImage(item: Material) {
    if (!picker || picker.signal.aborted) return
    // Newly imported files may not have dimensions from the indexer yet.
    if (!editing && (!item.width || !item.height)) {
      const image = new Image()
      image.src = item.url
      try {
        await image.decode()
        item = { ...item, width: image.naturalWidth, height: image.naturalHeight }
      } catch { /* Fall back to the default box and object-fit: contain. */ }
    }
    if (!picker.signal.aborted && canvas.current?.insertImage(item)) setPicker(undefined)
  }

  const selection = slideElements(slide).find((element) => element.id === selected)
  const canEditElements = !editing && !preview && !locked
  const canAdd = canEditElements && (slide.elements?.length ?? 0) < 48

  return <>
    {picker && !preview && !locked && <Dialog title="插入图片" onClose={() => setPicker(undefined)}>
      <MediaLibrary project={project} onChoose={chooseImage} />
    </Dialog>}
    <div className="edit-toolbar">
      <Button variant="ghost" size="sm" disabled={preview || locked || slides.length >= 40} onClick={() => add()}><Plus size={15} /> 新建页</Button>
      <Button variant="ghost" size="icon" title="复制当前页" aria-label="复制当前页" disabled={preview || locked || slides.length >= 40} onClick={() => add(true)}><Copy size={16} /></Button>
      <Button variant="ghost" size="icon" title="删除当前页" aria-label="删除当前页" disabled={preview || locked || slides.length < 2} onClick={() => {
        setPageGeneration(value => value + 1)
        setEditingPage(undefined)
        onChange({ slides: slides.filter((_, i) => i !== index) })
        onIndex(Math.min(index, slides.length - 2))
      }}><Trash2 size={16} /></Button>
      <span className="toolbar-separator" />
      <Select aria-label="幻灯片版式" className="toolbar-select" disabled={preview || locked} value={slide.layout} onChange={(event) => change({ layout: event.currentTarget.value as Slide['layout'] })}>
        <option value="cover">封面</option><option value="list">正文</option><option value="quote">引用</option>
      </Select>
      <div className="toolbar-end">
        <Button variant="ghost" size="sm" disabled={preview || locked} aria-pressed={editing}
          onClick={() => setEditingPage(editing ? undefined : index)}>
          {editing ? <><Check size={15} /> 完成编辑</> : <><CodeXml size={15} /> 编辑 Markdown</>}
        </Button>
        <Button variant="ghost" size="sm" onClick={onPresent}><Maximize size={15} />全屏播放</Button>
        <Button variant="ghost" size="icon" title="上一页" aria-label="上一页" disabled={!index} onClick={() => onIndex(index - 1)}><ArrowLeft size={16} /></Button>
        <Button variant="ghost" size="icon" title="下一页" aria-label="下一页" disabled={index === slides.length - 1} onClick={() => onIndex(index + 1)}><ArrowRight size={16} /></Button>
      </div>
    </div>
    <div className="slide-scroll scrollbar">
      <div className="deck-workspace">
        <div className="deck-meta"><Presentation size={14} /> 演示文稿 · 16:9</div>
        {preview ? <h1 className="deck-name">{doc.title}</h1> : <input className="deck-name" aria-label="演示文稿标题" value={doc.title} maxLength={160} readOnly={locked} onChange={(event) => onChange({ title: event.currentTarget.value })} />}
        {!preview && !locked && <div className="slide-element-tools" aria-label="编辑幻灯片元素">
          {canEditElements && <Button size="sm" variant="ghost" disabled={!canAdd} onClick={() => insert('text', '新文本')}><Type size={15} />文本框</Button>}
          <Button size="sm" variant="ghost" disabled={!editing && !canAdd} onClick={() => setPicker(new AbortController())}><ImagePlus size={15} />图片</Button>
          {canEditElements && <>
            <Button size="sm" variant="ghost" disabled={!canAdd} onClick={() => insert('rect')}><Square size={15} />矩形</Button>
            <Button size="sm" variant="ghost" disabled={!canAdd} onClick={() => insert('ellipse')}><Circle size={15} />椭圆</Button>
            <Button size="sm" variant="ghost" disabled={!selection} onClick={() => {
              if (selection) change(deleteSlideElement(slide, selection))
              setSelected('')
            }}><Trash2 size={15} />删除元素</Button>
          </>}
        </div>}
        <SlideCanvas ref={canvas} key={`${index}-${pageGeneration}`} slide={slide} theme={doc.theme} index={index} count={slides.length}
          onChange={editing ? change : undefined} editor={canEditElements ? { selected, select: setSelected, change } : undefined} />
        <div className="filmstrip scrollbar" aria-label="幻灯片列表">
          {slides.map((page, i) => <button className={`slide-thumb theme-${doc.theme}`} type="button" key={i} aria-pressed={index === i} onClick={() => { setEditingPage(undefined); onIndex(i) }}>
            <span>{i + 1}</span><strong dangerouslySetInnerHTML={{ __html: slideTitleHTML(page.title || '空白页') }} />
          </button>)}
          <button className="slide-thumb thumb-add" type="button" title="添加幻灯片" aria-label="添加幻灯片" disabled={preview || locked || slides.length >= 40} onClick={() => add()}><Plus size={19} /></button>
        </div>
      </div>
    </div>
  </>
}
