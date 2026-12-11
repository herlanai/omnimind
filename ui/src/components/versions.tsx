import { useEffect, useState } from 'react'
import { History, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SlideCanvas } from './slide-canvas'
import { markdownHTML } from '@/lib/markdown'
import { docTitle, rpc, type Doc } from '@/lib/studio'

type Version = { id: number; created: string; title: string; reason: 'initial' | 'save' | 'ai' | 'restore' }
const labels: Record<Version['reason'], string> = { initial: '初始版本', save: '编辑保存', ai: 'AI 改写', restore: '版本恢复' }
const day = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function VersionHistory({ project, doc, restoring, onRestore }: {
  project: string; doc: Doc; restoring: boolean; onRestore: (id: number) => void
}) {
  const [versions, setVersions] = useState<Version[]>([])
  const [selected, setSelected] = useState(0)
  const [snapshot, setSnapshot] = useState<Doc>()
  const [loading, setLoading] = useState(false)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let stale = false
    setLoading(true)
    void rpc<Version[]>('version.list', { project, id: doc.id }).then((values) => {
      if (!stale) {
        setVersions(values)
        setMore(values.length === 40)
        setSelected(values[0]?.id || 0)
      }
    }).catch((reason) => { if (!stale) setError(String(reason.message || reason)) })
      .finally(() => { if (!stale) setLoading(false) })
    return () => { stale = true }
  }, [project, doc.id])

  useEffect(() => {
    if (!selected) return
    let stale = false
    setSnapshot(undefined)
    void rpc<Doc>('version.get', { project, id: doc.id, version: selected }).then((value) => {
      if (!stale) setSnapshot(value)
    }).catch((reason) => { if (!stale) setError(String(reason.message || reason)) })
    return () => { stale = true }
  }, [project, doc.id, selected])

  async function moreVersions() {
    setLoading(true)
    try {
      const values = await rpc<Version[]>('version.list', { project, id: doc.id, before: versions.at(-1)?.id || 0 })
      setVersions((previous) => [...previous, ...values])
      setMore(values.length === 40)
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setLoading(false) }
  }

  return <div className="modal-content versions-panel">
    {error && <p className="editor-form-error" role="alert">{error}</p>}
    <div className="versions-layout">
      <div className="version-list scrollbar" aria-label="保存的版本">
        {versions.map((version) => <button type="button" aria-pressed={version.id === selected} key={version.id} onClick={() => setSelected(version.id)}>
          <History size={15} /><span><strong>{labels[version.reason] || version.reason}</strong>
            <small>{day.format(new Date(version.created))}</small>
          </span>
        </button>)}
        {more && <Button variant="ghost" size="sm" disabled={loading} onClick={moreVersions}>更早的版本</Button>}
        {loading && <p role="status">正在读取版本…</p>}
      </div>
      <div className="version-preview scrollbar" aria-label="版本预览">
        {snapshot ? <><h3>{docTitle(snapshot)}</h3>
          {snapshot.kind === 'article'
            ? <div className="chat-markdown" dangerouslySetInnerHTML={{ __html: markdownHTML(snapshot.body, true) }} />
            : <div className="version-slide-list">{snapshot.slides.map((slide, index) => <SlideCanvas key={index} slide={slide} theme={snapshot.theme} index={index} count={snapshot.slides.length} />)}</div>}
        </> : <p>选择要查看的版本</p>}
      </div>
    </div>
    <div className="version-footer">
      <span>恢复会保存为一个新的版本，历史记录可继续查看。</span>
      <Button size="sm" disabled={!snapshot || restoring || !selected} onClick={() => onRestore(selected)}><RotateCcw size={15} />恢复此版本</Button>
    </div>
  </div>
}
