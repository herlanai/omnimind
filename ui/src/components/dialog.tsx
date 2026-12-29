import { Dialog as LiquidDialog } from '@liquiduikit/react'
import type { ReactNode } from 'react'

export function Dialog({ title, onClose, children, notice }: {
  title: string
  onClose: () => void
  children: ReactNode
  notice?: string
}) {
  return (
    <LiquidDialog title={title} open closeLabel="关闭" className="modal" onOpenChange={(open) => { if (!open) onClose() }}>
      {children}
      {notice && <div className="dialog-notice" role="status">{notice}</div>}
    </LiquidDialog>
  )
}
