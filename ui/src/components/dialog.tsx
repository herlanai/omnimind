import { Dialog as RanyeDialog } from '@openvibekit/ranyeui'
import type { ReactNode } from 'react'

export function Dialog({ title, onClose, children, notice }: {
  title: string
  onClose: () => void
  children: ReactNode
  notice?: string
}) {
  return (
    <RanyeDialog title={title} open closeLabel="关闭" className="modal" onOpenChange={(open) => { if (!open) onClose() }}>
      {children}
      {notice && <div className="dialog-notice" role="status">{notice}</div>}
    </RanyeDialog>
  )
}
