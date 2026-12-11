import { useMemo, useState } from 'react'
import { diffLines } from 'diff'
import { ArrowLeft, ArrowRight, Check, LoaderCircle, Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { docTitle, type Doc } from '@/lib/studio'
import { markdownHTML } from '@/lib/markdown'
import { revisionDraft, revisionMatches, type Revision } from '@/lib/revision'
import { SlideCanvas } from './slides'

export function RevisionCanvas({ doc, revision, resolving, onApply, onDismiss }: {
  doc: Doc; revision: Revision; resolving: boolean
  onApply: (id: string) => void; onDismiss: (id: string) => void
}) {
  const [view, setView] = useState<'modified' | 'diff' | 'original'>('modified')
  const [selectedPage, setSelectedPage] = useState(revision.target === 'slide' ? revision.slide : 0)
  const matched = revisionMatches(doc, revision)
  const display = view === 'original' ? doc : revisionDraft(doc, revision)
  const count = display.slides.length
  const page = Math.max(0, Math.min(count - 1, selectedPage))
  const slide = display.slides[page]

  return <section className="revision-canvas" aria-label="作品改写预览">
    <div className="canvas-review-toolbar">
      <div className="canvas-review-title" role="status">
        {revision.live ? <LoaderCircle size={16} className="spinning" /> : <Sparkles size={16} />}
        <strong>{revision.live ? '正在改写作品' : '改写待确认'}</strong>
      </div>
      <div className="canvas-review-tabs" aria-label="改写对比">
        <Button size="sm" variant="ghost" aria-pressed={view === 'modified'} onClick={() => setView('modified')}>修改后</Button>
        <Button size="sm" variant="ghost" aria-pressed={view === 'diff'} onClick={() => setView('diff')}>差异</Button>
        <Button size="sm" variant="ghost" aria-pressed={view === 'original'} onClick={() => setView('original')}>原文</Button>
      </div>
      {!revision.live && <div className="canvas-review-actions">
        <Button size="sm" variant="ghost" disabled={resolving} onClick={() => onDismiss(revision.id)}><X size={14} />忽略</Button>
        <Button size="sm" disabled={resolving || !matched} onClick={() => onApply(revision.id)}><Check size={14} />应用到作品</Button>
      </div>}
    </div>
    {!matched && <p className="canvas-review-warning" role="status">原文已发生变化。可查看这份建议，或忽略后重新生成。</p>}
    {view === 'diff' || (!matched && view === 'modified')
      ? <ChangeDiff before={revision.base || ''} after={revision.proposal || ''} />
      : doc.kind === 'article'
        ? <div className="article-scroll scrollbar"><article className={`writing-page theme-${doc.theme}`}>
          <h1 className="article-title">{docTitle(doc)}</h1>
          {doc.cover && <img className="article-cover" alt="" src={doc.cover} />}
          <div className="prose-content" dangerouslySetInnerHTML={{ __html: markdownHTML(display.body) }} />
        </article></div>
        : <div className="slide-scroll scrollbar"><div className="deck-workspace">
          {slide && <SlideCanvas slide={slide} theme={doc.theme} index={page} count={count} />}
          <div className="canvas-review-pagination">
            <Button size="icon" variant="ghost" aria-label="预览上一页" disabled={page <= 0} onClick={() => setSelectedPage(page - 1)}><ArrowLeft size={16} /></Button>
            <span>{page + 1} / {count}</span>
            <Button size="icon" variant="ghost" aria-label="预览下一页" disabled={page >= count - 1} onClick={() => setSelectedPage(page + 1)}><ArrowRight size={16} /></Button>
          </div>
        </div></div>}
  </section>
}

function ChangeDiff({ before, after }: { before: string; after: string }) {
  const changes = useMemo(() => after ? diffLines(before, after, { maxEditLength: 400, timeout: 80 }) : [], [before, after])
  return <div className="canvas-review-diff scrollbar" aria-label="改写差异">
    {!after ? <p>修改内容生成后会显示在这里。</p> :
      changes ? <pre>{changes.map((part, i) => part.added
        ? <ins key={i}>{part.value}</ins> : part.removed
          ? <del key={i}>{part.value}</del> : <span key={i}>{part.value}</span>)}</pre>
      : <><h3>原文</h3><pre>{before}</pre><h3>修改后</h3><pre>{after}</pre></>}
  </div>
}
