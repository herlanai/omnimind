import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function Dialog({ title, onClose, children, notice }: { title: string; onClose: () => void; children: ReactNode; notice?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const element = ref.current
    if (element && !element.open) {
      element.showModal()
      element.querySelector<HTMLElement>('[data-dialog-autofocus]')?.focus()
    }
    return () => { if (element?.open) element.close() }
  }, [])
  return <dialog ref={ref} className="modal" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section>
      <header className="modal-header"><h2 id={titleId}>{title}</h2>
        <Button variant="ghost" size="icon" aria-label="关闭" onClick={onClose}><X size={18} /></Button>
      </header>
      {children}
      {notice && <div className="dialog-notice" role="status">{notice}</div>}
    </section>
  </dialog>
}
