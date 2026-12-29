import { useImperativeHandle, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent, type Ref } from 'react'
import { droppedMaterial, hasMaterial, insertMaterialMarkdown, textareaPositionAtPoint, type Material } from '@/lib/media'
import { slideBodyHTML, slideTitleHTML } from '@/lib/slide-markdown'
import { slideElements, moveSlideElement, deleteSlideElement, editSlideElement } from '@/lib/slide-layout'
import type { Doc, Slide, SlideElement } from '@/lib/studio'
import './slide-material.css'

export type SlideEditorHandle = { insertImage: (item: Material) => boolean }

type EditCanvas = { selected: string; select: (id: string) => void; change: (patch: Partial<Slide>) => void }
type Point = { x: number; y: number }
type Drag = {
  pointer: number; startX: number; startY: number; width: number; height: number
  element: SlideElement; resize: boolean; next?: SlideElement
}

function clamp(value: number, low: number, high: number) {
  return Math.round(Math.max(low, Math.min(value, high)) * 10) / 10
}

function canvasPoint(event: PointerEvent<HTMLDivElement> | DragEvent<HTMLDivElement>): Point {
  const rect = event.currentTarget.getBoundingClientRect()
  return {
    x: clamp((event.clientX - rect.left) * 100 / rect.width, 0, 100),
    y: clamp((event.clientY - rect.top) * 100 / rect.height, 0, 100),
  }
}

function imageBox(item: Material, center: Point): SlideElement {
  // Width and height use different percentage scales on a 16:9 canvas.
  const ratio = item.width && item.height ? item.width / item.height : 4 / 3
  const w = clamp(46 * ratio * 9 / 16, 4, 40)
  const h = clamp(40 / ratio * 16 / 9, 4, 46)
  return {
    id: crypto.randomUUID(), kind: 'image', value: item.url, w, h,
    x: clamp(center.x - w / 2, 0, 100 - w),
    y: clamp(center.y - h / 2, 0, 100 - h),
  }
}

export function SlideCanvas({ ref, slide, theme, index, count, onChange, editor }: {
  ref?: Ref<SlideEditorHandle>
  slide: Slide; theme: Doc['theme']; index: number; count: number
  onChange?: (patch: Partial<Slide>) => void; editor?: EditCanvas
}) {
  const canvas = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLTextAreaElement>(null)
  const caret = useRef<HTMLTextAreaElement>(null)
  const textField = useRef<HTMLTextAreaElement>(null)
  const lastClick = useRef<Point | undefined>(undefined)
  const [dropPoint, setDropPoint] = useState<Point>()
  const drag = useRef<Drag | null>(null)
  const [draft, setDraft] = useState<SlideElement>()
  const [editing, setEditing] = useState('')
  const elements = useMemo(() => onChange ? [] : slideElements(slide), [slide, onChange])

  function insertImage(item: Material, drop?: DragEvent<HTMLDivElement>) {
    const area = body.current
    if (onChange && area) {
      const position = drop ? textareaPositionAtPoint(area, drop.clientX, drop.clientY)
        : caret.current === area ? area.selectionEnd : area.value.length
      insertMaterialMarkdown(area, item, position, value => onChange({ body: value }))
      return true
    }
    if (!editor || (slide.elements?.length ?? 0) >= 48) return false
    // A drop onto a live text box can precede blur. Commit the text and
    // image in a single edit, including changes to a custom text element.
    const field = textField.current
    const text = elements.find(element => element.id === editing)
    const pending = field && text && field.value !== (text.value ?? '')
      ? editSlideElement(slide, text, field.value) : {}
    const offset = ((slide.elements?.length ?? 0) % 5) * 3
    const center = drop ? canvasPoint(drop) : lastClick.current ?? { x: 50 + offset, y: 50 + offset }
    const image = imageBox(item, center)
    // Ignore a late focusout from the textarea being removed.
    textField.current = null
    setEditing('')
    editor.change({ ...pending, ...moveSlideElement({ ...slide, ...pending }, image) })
    editor.select(image.id)
    requestAnimationFrame(() => {
      canvas.current?.querySelector<HTMLElement>(`[data-slide-element="${image.id}"]`)?.focus({ preventScroll: true })
    })
    return true
  }

  useImperativeHandle(ref, () => ({ insertImage }))

  function acceptsDrop(event: DragEvent<HTMLDivElement>) {
    return onChange ? event.target === body.current : !!editor && (slide.elements?.length ?? 0) < 48
  }

  function dragOver(event: DragEvent<HTMLDivElement>) {
    if (!hasMaterial(event.dataTransfer)) return
    event.preventDefault()
    const accepted = acceptsDrop(event)
    event.dataTransfer.dropEffect = accepted ? 'copy' : 'none'
    setDropPoint(accepted ? canvasPoint(event) : undefined)
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    setDropPoint(undefined)
    if (!hasMaterial(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    const item = droppedMaterial(event.dataTransfer)
    if (item && acceptsDrop(event)) insertImage(item, event)
  }

  function start(event: PointerEvent, element: SlideElement, resize = false) {
    if (!editor || event.button !== 0 || editing === element.id) return
    const bounds = canvas.current?.getBoundingClientRect()
    if (!bounds) return
    event.stopPropagation()
    editor.select(element.id)
    const box = event.currentTarget.closest<HTMLElement>('[data-slide-element]')
    box?.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      pointer: event.pointerId, startX: event.clientX, startY: event.clientY, width: bounds.width,
      height: bounds.height, element, resize,
    }
  }

  function move(event: PointerEvent) {
    const active = drag.current
    if (!active || active.pointer !== event.pointerId) return
    const { element, resize } = active
    const dx = event.clientX - active.startX
    const dy = event.clientY - active.startY
    if (!active.next && Math.hypot(dx, dy) < 3) return
    const x = dx * 100 / active.width
    const y = dy * 100 / active.height
    active.next = resize
      ? { ...element, w: clamp(element.w + x, 4, 100 - element.x), h: clamp(element.h + y, 4, 100 - element.y) }
      : { ...element, x: clamp(element.x + x, 0, 100 - element.w), y: clamp(element.y + y, 0, 100 - element.h) }
    setDraft(active.next)
  }

  function end(event: PointerEvent, cancel = false) {
    const active = drag.current
    if (!active || active.pointer !== event.pointerId) return
    drag.current = null
    setDraft(undefined)
    if (active.next && !cancel && editor) editor.change(moveSlideElement(slide, active.next))
  }

  function keys(event: KeyboardEvent, element: SlideElement) {
    if (!editor || event.target !== event.currentTarget) return
    if (event.key === 'Escape') editor.select('')
    else if (event.key === 'Backspace' || event.key === 'Delete') {
      editor.change(deleteSlideElement(slide, element))
      editor.select('')
    } else if (event.key === 'Enter' && ['title', 'body', 'text'].includes(element.kind)) {
      setEditing(element.id)
    } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      const step = event.shiftKey ? 3 : .5
      const x = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
      const y = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
      editor.change(moveSlideElement(slide, { ...element, x: clamp(element.x + x, 0, 100 - element.w), y: clamp(element.y + y, 0, 100 - element.h) }))
    } else return
    event.preventDefault()
    event.stopPropagation()
  }

  return <div ref={canvas} className={`slide-canvas theme-${theme} slide-${slide.layout} ${onChange ? 'slide-source' : 'slide-elements'} ${editor ? 'slide-editable' : ''}`}
    onDragOver={dragOver} onDrop={drop} onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDropPoint(undefined)
    }}
    onPointerDownCapture={event => {
      if (editor && event.button === 0 && !(event.target instanceof HTMLTextAreaElement)) lastClick.current = canvasPoint(event)
    }}
    onPointerDown={(event) => { if (event.target === event.currentTarget) editor?.select('') }}>
    <div className="slide-mark" />
    {onChange ? <>
      <textarea className="slide-title-input" aria-label="幻灯片标题" rows={2} value={slide.title}
        maxLength={170} onChange={(event) => onChange({ title: event.currentTarget.value.replace(/\n/g, '') })} placeholder="幻灯片标题" />
      <textarea ref={body} className="slide-body-input" aria-label="幻灯片正文" value={slide.body}
        onFocus={event => { caret.current = event.currentTarget }}
        maxLength={45000} onChange={(event) => onChange({ body: event.currentTarget.value })} placeholder="幻灯片正文" />
    </> : elements.map((element) => {
      const position = draft?.id === element.id ? draft : element
      const isText = ['title', 'body', 'text'].includes(element.kind)
      const selected = editor?.selected === element.id
      const isEditing = !!editor && editing === element.id
      const label = { title: '标题', body: '正文', text: '文本框', rect: '矩形', ellipse: '椭圆', image: '图片' }[element.kind]
      return <div key={element.id} data-slide-element={element.id} className={`slide-element element-${element.kind} ${selected ? 'element-selected' : ''}`}
        aria-label={editor ? label : undefined} title={editor && isText && !isEditing ? '双击编辑文字' : undefined} tabIndex={editor ? 0 : undefined}
        style={{ left: position.x + '%', top: position.y + '%', width: position.w + '%', height: position.h + '%' }}
        onPointerDown={(event) => start(event, element)} onPointerMove={move}
        onPointerUp={(event) => end(event)} onPointerCancel={(event) => end(event, true)}
        onDoubleClick={() => { if (editor && isText) setEditing(element.id) }}
        onKeyDown={(event) => keys(event, element)} onFocus={() => editor?.select(element.id)}>
        {isEditing ? <textarea ref={textField} autoFocus aria-label={`编辑${label}`} defaultValue={element.value}
          maxLength={element.kind === 'title' ? 170 : element.kind === 'body' ? 45000 : 1800}
          onPointerDown={(event) => event.stopPropagation()}
          onBlur={(event) => {
            if (event.currentTarget !== textField.current) return
            if (event.currentTarget.value !== (element.value ?? '')) editor.change(editSlideElement(slide, element, event.currentTarget.value))
            setEditing('')
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' || (event.key === 'Enter' && (element.kind === 'title' || event.metaKey || event.ctrlKey))) {
              event.preventDefault()
              event.currentTarget.blur()
            }
          }} />
          : <SlideElementContent element={element} />}
        {selected && !isEditing && <div className="slide-resize-handle" title="拖动调整大小" onPointerDown={(event) => start(event, element, true)} />}
      </div>
    })}
    <span className="slide-number">{String(index + 1).padStart(2, '0')} / {count}</span>
    {dropPoint && (editor || onChange) && <span className="slide-material-target" aria-hidden="true"
      style={{ left: dropPoint.x + '%', top: dropPoint.y + '%' }} />}
  </div>
}

function SlideElementContent({ element }: { element: SlideElement }) {
  const value = element.value ?? ''
  const html = useMemo(() => element.kind === 'title' ? slideTitleHTML(value)
    : element.kind === 'body' || element.kind === 'text' ? slideBodyHTML(value) : '', [element.kind, value])
  if (element.kind === 'title') return <h2 className="slide-title" dangerouslySetInnerHTML={{ __html: html }} />
  if (element.kind === 'body' || element.kind === 'text') return <div className="slide-body slide-markdown scrollbar" dangerouslySetInnerHTML={{ __html: html }} />
  if (element.kind === 'image') return <img src={value} alt={element.id.startsWith('embedded-') ? '生成的图片' : '幻灯片图片'} draggable={false} />
  return <div className="canvas-shape" />
}
