import { useEffect, useRef, useState, type PointerEvent } from 'react'

export type ResizablePanel = 'sidebar' | 'assistant'

const limits = {
  sidebar: { min: 120, max: 380 },
  assistant: { min: 220, max: 560 },
}

export function storedPanelWidth(panel: ResizablePanel): number | undefined {
  try {
    const saved = Number(localStorage.getItem(`omnimind.panel-width.${panel}`))
    if (saved >= limits[panel].min && saved <= limits[panel].max) return saved
  } catch { /* The panel still works without storage. */ }
}

export function PanelResizeHandle({ panel, panelId, width, onWidth }: {
  panel: ResizablePanel
  panelId: string
  width?: number
  onWidth: (width?: number) => void
}) {
  const { min, max } = limits[panel]
  const direction = panel === 'sidebar' ? 1 : -1
  const [measured, setMeasured] = useState<number>()
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ pointer: number; start: number; width: number; previous?: number; next?: number } | null>(null)

  useEffect(() => {
    const element = document.getElementById(panelId)
    if (!element) return
    const measure = () => setMeasured(Math.round(element.getBoundingClientRect().width))
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [panelId])

  function limit(value: number) {
    return Math.round(Math.min(max, Math.max(min, value)))
  }

  function persist(value?: number) {
    try {
      const key = `omnimind.panel-width.${panel}`
      if (value === undefined) localStorage.removeItem(key)
      else localStorage.setItem(key, String(value))
    } catch { /* The current size remains available in memory. */ }
  }

  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const active = drag.current
    if (!active || active.pointer !== event.pointerId) return
    drag.current = null
    setDragging(false)
    if (cancelled) onWidth(active.previous)
    else if (active.next !== undefined) persist(active.next)
  }

  return (
    <div
      className={`panel-resize panel-resize-${panel}${dragging ? ' dragging' : ''}`}
      role="separator"
      aria-label={panel === 'sidebar' ? '调整项目侧栏宽度' : '调整创作助手宽度'}
      aria-controls={panelId}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={measured ?? width}
      tabIndex={0}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || measured === undefined) return
        event.preventDefault()
        event.currentTarget.focus()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointer: event.pointerId, start: event.clientX, width: measured, previous: width }
        setDragging(true)
      }}
      onPointerMove={(event) => {
        const active = drag.current
        if (!active || active.pointer !== event.pointerId || event.clientX === active.start && active.next === undefined) return
        active.next = limit(active.width + direction * (event.clientX - active.start))
        onWidth(active.next)
      }}
      onPointerUp={(event) => finish(event)}
      onPointerCancel={(event) => finish(event, true)}
      onLostPointerCapture={(event) => finish(event, true)}
      onDoubleClick={() => { onWidth(undefined); persist() }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
        if (measured === undefined) return
        event.preventDefault()
        const step = (event.shiftKey ? 32 : 8) * direction
        const next = limit(event.key === 'Home' ? min : event.key === 'End' ? max
          : measured + (event.key === 'ArrowRight' ? step : -step))
        onWidth(next)
        persist(next)
      }}
    />
  )
}
