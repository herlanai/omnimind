import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { slideBodyHTML, slideTitleHTML } from '@/lib/slide-markdown'
import { slideElements, moveSlideElement, deleteSlideElement, editSlideElement } from '@/lib/slide-layout'
import type { Doc, Slide, SlideElement } from '@/lib/studio'

type EditCanvas = { selected: string; select: (id: string) => void; change: (patch: Partial<Slide>) => void }
type Drag = {
  pointer: number; startX: number; startY: number; width: number; height: number
  element: SlideElement; resize: boolean; next?: SlideElement
}

function clamp(value: number, low: number, high: number) {
  return Math.round(Math.max(low, Math.min(value, high)) * 10) / 10
}

export function SlideCanvas({ slide, theme, index, count, onChange, editor }: {
  slide: Slide; theme: Doc['theme']; index: number; count: number
  onChange?: (patch: Partial<Slide>) => void; editor?: EditCanvas
}) {
  const canvas = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [draft, setDraft] = useState<SlideElement>()
  const [editing, setEditing] = useState('')
  const elements = useMemo(() => onChange ? [] : slideElements(slide), [slide, onChange])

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
    onPointerDown={(event) => { if (event.target === event.currentTarget) editor?.select('') }}>
    <div className="slide-mark" />
    {onChange ? <>
      <textarea className="slide-title-input" aria-label="幻灯片标题" rows={2} value={slide.title}
        maxLength={170} onChange={(event) => onChange({ title: event.currentTarget.value.replace(/\n/g, '') })} placeholder="幻灯片标题" />
      <textarea className="slide-body-input" aria-label="幻灯片正文" value={slide.body}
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
        {isEditing ? <textarea autoFocus aria-label={`编辑${label}`} defaultValue={element.value}
          maxLength={element.kind === 'title' ? 170 : element.kind === 'body' ? 45000 : 1800}
          onPointerDown={(event) => event.stopPropagation()}
          onBlur={(event) => {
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
  </div>
}

function SlideElementContent({ element }: { element: SlideElement }) {
  const value = element.value ?? ''
  const html = useMemo(() => element.kind === 'title' ? slideTitleHTML(value)
    : element.kind === 'body' || element.kind === 'text' ? slideBodyHTML(value) : '', [element.kind, value])
  if (element.kind === 'title') return <h2 className="slide-title" dangerouslySetInnerHTML={{ __html: html }} />
  if (element.kind === 'body' || element.kind === 'text') return <div className="slide-body slide-markdown scrollbar" dangerouslySetInnerHTML={{ __html: html }} />
  if (element.kind === 'image') return <img src={value} alt={element.id.startsWith('embedded-') ? 'Codex 生成的图片' : '幻灯片图片'} draggable={false} />
  return <div className="canvas-shape" />
}
