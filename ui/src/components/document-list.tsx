import { useState } from 'react'
import { FileText, Plus, Presentation, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu } from '@/components/ui/liquid'
import { docTitle, type Doc, type Project } from '@/lib/studio'
import { Dialog } from './dialog'

type DocumentListProps = {
  project: Project
  active?: string
  onSelect: (id: string) => void
  onCreate: () => void
  onDelete: (id: string) => Promise<void>
}

export function DocumentList({ project, active, onSelect, onCreate, onDelete }: DocumentListProps) {
  const [menu, setMenu] = useState('')
  const [target, setTarget] = useState('')
  const index = project.documents.findIndex(d => d.id === target)
  const removing = project.documents[index]

  return <div className="document-list">
    {project.documents.map(doc => <DropdownMenu key={doc.id} className="document-menu" align="start"
      open={menu === doc.id} aria-label="作品操作"
      onOpenChange={open => setMenu(prev => open ? doc.id : prev === doc.id ? '' : prev)}
      trigger={<>{doc.kind === 'article' ? <FileText size={15} /> : <Presentation size={15} />}<span>{docTitle(doc)}</span></>}
      triggerProps={{
        variant: 'ghost', size: 'sm', type: 'button', title: docTitle(doc),
        className: active === doc.id ? 'document-row current' : 'document-row',
        'aria-current': active === doc.id ? 'page' : undefined,
        onClick: event => {
          event.preventDefault()
          if (event.ctrlKey) return setMenu(doc.id)
          setMenu('')
          onSelect(doc.id)
        },
        onContextMenu: event => {
          event.preventDefault()
          setMenu(doc.id)
        },
        onKeyDown: event => {
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault()
            setMenu(doc.id)
          }
        },
      }}
      items={[{ label: '删除', icon: <Trash2 size={15} />, onSelect: () => setTarget(doc.id) }]} />)}
    {!project.documents.length && <Button variant="ghost" size="sm" type="button" className="document-row create-in-project"
      onClick={onCreate}><Plus size={14} /> 新建作品</Button>}
    {removing && <DeleteDocument doc={removing} project={project.name} position={index + 1}
      onClose={() => setTarget('')} onDelete={onDelete} />}
  </div>
}

function DeleteDocument({ doc, project, position, onClose, onDelete }: {
  doc: Doc
  project: string
  position: number
  onClose: () => void
  onDelete: DocumentListProps['onDelete']
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const article = doc.kind === 'article'
  async function remove() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await onDelete(doc.id)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '删除失败，请重试')
      setBusy(false)
    }
  }

  return <Dialog title="删除作品" onClose={() => { if (!busy) onClose() }}>
    <div className="modal-content remove-document">
      <div>
        <span className="choice-icon">{article ? <FileText size={20} /> : <Presentation size={20} />}</span>
        <div>
          <strong>{docTitle(doc)}</strong>
          <small>{project} · 第 {position} 项 · {article ? 'Markdown 文章' : doc.slides.length + ' 页演示文稿'}</small>
        </div>
      </div>
      <p>这{article ? '篇文章' : '份演示文稿'}及其历史版本和 AI 对话将被永久删除。项目素材会保留。</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
        <Button type="button" disabled={busy} onClick={remove}>{busy ? '正在删除…' : '删除'}</Button>
      </footer>
    </div>
  </Dialog>
}
