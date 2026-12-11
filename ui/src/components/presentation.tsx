import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { type Doc, rpc } from '@/lib/studio'
import { Button } from '@/components/ui/button'
import { SlideCanvas } from './slides'

export function PresentationPlayer({ doc, initialIndex, desktop, onClose }: {
  doc: Doc; initialIndex: number; desktop: boolean; onClose: (index: number) => void
}) {
  const [index, setIndex] = useState(initialIndex)
  const current = useRef(initialIndex)
  const player = useRef<HTMLDivElement>(null)
  const native = useRef(false)
  const exit = useRef(onClose)
  exit.current = onClose
  const count = doc.slides.length
  current.current = index
  const slide = doc.slides[index]

  useEffect(() => {
    const el = player.current
    if (!el) return
    el.focus()
    let disposed = false
    if (desktop) {
      void rpc<boolean>('window.presentation', { enabled: true }).then((changed) => {
        native.current = changed
        if (disposed && changed) void rpc('window.presentation', { enabled: false }).catch(() => {})
      }).catch(() => {})
    }
    function keys(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        exit.current(current.current)
      } else if (['PageDown', 'ArrowRight', 'ArrowDown', ' '].includes(event.key) &&
        !(event.target instanceof HTMLButtonElement && event.key === ' ')) {
        event.preventDefault()
        setIndex((value) => Math.min(count - 1, value + 1))
      } else if (['PageUp', 'ArrowLeft', 'ArrowUp'].includes(event.key)) {
        event.preventDefault()
        setIndex((value) => Math.max(0, value - 1))
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault()
        setIndex(event.key === 'Home' ? 0 : count - 1)
      }
    }
    function fullscreenChange() {
      if (!document.fullscreenElement && !desktop) exit.current(current.current)
    }
    document.addEventListener('keydown', keys)
    document.addEventListener('fullscreenchange', fullscreenChange)
    return () => {
      disposed = true
      document.removeEventListener('keydown', keys)
      document.removeEventListener('fullscreenchange', fullscreenChange)
      if (native.current) void rpc('window.presentation', { enabled: false }).catch(() => {})
      if (document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(() => {})
    }
  }, [count, desktop])

  if (!slide) return null
  return <div role="dialog" aria-modal="true" aria-label="全屏播放" tabIndex={-1} ref={player} className="presentation-player">
    <div className="presentation-page"><SlideCanvas slide={slide} index={index} count={count} theme={doc.theme} /></div>
    <div className="presentation-controls">
      <Button size="icon" variant="ghost" aria-label="上一张" disabled={index === 0} onClick={() => setIndex(index - 1)}><ChevronLeft size={18} /></Button>
      <span aria-live="polite">{index + 1} / {count}</span>
      <Button size="icon" variant="ghost" aria-label="下一张" disabled={index >= count - 1} onClick={() => setIndex(index + 1)}><ChevronRight size={18} /></Button>
      <Button size="icon" variant="ghost" aria-label="退出播放" onClick={() => onClose(index)}><X size={19} /></Button>
    </div>
  </div>
}
