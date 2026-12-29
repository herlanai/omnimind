import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, Copy, FileText, RotateCcw, Sparkles, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input, SegmentedControl, Select, Textarea } from '@/components/ui/liquid'
import { generateArticleLayout } from '@/lib/agent'
import { articleLayouts, articlePreview } from '@/lib/article-export'
import { normalizeArticleLayout, type ArticleLayout } from '@/lib/article-layout'
import { interactions, wechatImages, type Interaction } from '@/lib/article-interaction'
import { copyArticle, copyArticleText, exportDoc } from '@/lib/export'
import { docTitle, themes, type AISettings, type Doc } from '@/lib/studio'
import { Dialog } from './dialog'
import { ModelSettings } from './model-controls'
import './article-export.css'

type Props = {
  doc: Doc
  project: string
  desktop: boolean
  notify: (text: string) => void
  ai: AISettings
  onSettingsSaved: (settings: AISettings) => void
  flush: () => Promise<void>
}

type LayoutChoices = { selected: string; designs: ArticleLayout[] }
const historyLimit = 5

function loadChoices(key: string): LayoutChoices {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null')
    if (saved && Array.isArray(saved.designs)) {
      const designs: ArticleLayout[] = saved.designs.slice(0, historyLimit).map(normalizeArticleLayout)
      if (designs.some((_, i) => saved.selected === 'ai-' + i) || articleLayouts.some(p => p.id === saved.selected)) {
        return { selected: saved.selected, designs }
      }
    }
  } catch { /* Ignore unavailable storage and outdated designs. */ }
  return { selected: 'original', designs: [] }
}

export function ArticleExport({ doc, project, desktop, notify, ai, onSettingsSaved, flush }: Props) {
  const storageKey = 'omnimind.export-layout.' + doc.id
  const [choices, setChoices] = useState(() => loadChoices(storageKey))
  const aiLayout = choices.designs.find((_, i) => choices.selected === 'ai-' + i)
  const layout = aiLayout ? 'ai' : choices.selected
  const [prompt, setPrompt] = useState('')
  const [settings, setSettings] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [layoutError, setLayoutError] = useState('')
  const task = useRef<AbortController | null>(null)
  useEffect(() => () => task.current?.abort(), [])
  const [mode, setMode] = useState<Interaction>('tap')
  const [includeHeading, setIncludeHeading] = useState(true)
  const [links, setLinks] = useState('')
  const [bindings, setBindings] = useState<string[]>()
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)
  const working = exporting || generating
  const [reset, setReset] = useState(0)
  const preview = useRef<HTMLDivElement>(null)
  const article = useMemo(() => {
    try {
      return articlePreview(doc, layout, { mode, includeHeading, aiLayout })
    } catch {
      return null
    }
  }, [doc, layout, mode, includeHeading, aiLayout])
  const activeMode = article && (article.count || article.images.length || article.questions) ? mode : 'static'
  const selected = interactions.find(item => item.id === activeMode)!

  function applyLayout(next: LayoutChoices) {
    setChoices(next)
    setError('')
    setLayoutError('')
    preview.current?.scrollTo(0, 0)
    if (next.designs.length) {
      try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* Session-only preview. */ }
    }
  }

  async function redesign() {
    if (working || task.current) return
    if (!ai.keySource) { setSettings(true); return }
    const controller = new AbortController()
    task.current = controller
    setGenerating(true)
    setLayoutError('')
    setError('')
    try {
      await flush()
      const preset = layout === 'original' ? themes.find(t => t.id === doc.theme) : articleLayouts.find(t => t.id === layout)
      const next = await generateArticleLayout(
        { project, id: doc.id },
        prompt.trim() || '根据这篇文章的内容，设计一套不同于当前排版的公众号版式。',
        JSON.stringify(aiLayout || preset), controller.signal,
      )
      if (controller.signal.aborted) return
      const previous = choices.designs.filter(item => JSON.stringify(item) !== JSON.stringify(next))
      applyLayout({ selected: 'ai-0', designs: [next, ...previous].slice(0, historyLimit) })
    } catch (reason) {
      if (!controller.signal.aborted) setLayoutError(reason instanceof Error ? reason.message : 'AI 排版失败，请重试')
    } finally {
      task.current = null
      setGenerating(false)
    }
  }

  async function run(action: 'copy' | 'title' | 'summary' | 'html' | 'md') {
    if (working || !article && action !== 'md') return
    setError('')
    setExporting(true)
    const publication = { mode: activeMode, includeHeading, wechatImages: bindings, aiLayout }
    try {
      if (action === 'html' || action === 'md') {
        if (await exportDoc(doc, action, desktop, layout, publication)) notify('已导出作品')
      } else {
        const ok = action === 'copy' ? await copyArticle(doc, desktop, layout, publication)
          : await copyArticleText(action === 'title' ? docTitle(doc) : article!.summary, desktop)
        if (!ok) throw new Error('剪贴板写入失败')
        notify(action === 'copy' ? '已复制公众号' + selected.label : action === 'title' ? '已复制标题' : '已复制摘要')
      }
    } catch (reason) {
      setError((reason instanceof Error ? reason.message : '操作失败') + (action === 'copy' ? '。也可保存 HTML 或手动复制预览。' : ''))
    } finally {
      setExporting(false)
    }
  }

  function bind() {
    if (!article) return
    try {
      setBindings(wechatImages(links, article.images.length))
      setError('')
      notify('已绑定，请重新复制公众号排版')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '微信配图绑定失败')
    }
  }

  return <div className="article-export">
    <section className="publication-tools scrollbar">
      {article && <>
        <div className="publication-row"><strong>公众号排版</strong>
          <Select aria-label="公众号版式" value={choices.selected} disabled={working}
            onChange={event => applyLayout({ ...choices, selected: event.target.value })}>
            {choices.designs.map((item, i) => <option key={'ai-' + i} value={'ai-' + i}>{`AI · ${item.name}`}</option>)}
            {articleLayouts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select>
        </div>
        <form className="publication-ai" onSubmit={event => { event.preventDefault(); void redesign() }}>
          {generating ? <>
            <span className="layout-progress" role="status">
              <span><Sparkles size={14} aria-hidden="true" />正在设计版式…</span>
              <span className="layout-progress-track" aria-hidden="true" />
            </span>
            <Button key="stop" variant="outline" size="sm" type="button" onClick={() => task.current?.abort()}><Square size={10} fill="currentColor" />停止生成</Button>
          </> : <>
            <Input aria-label="排版风格要求" placeholder="风格要求（可选）" value={prompt} maxLength={500} disabled={working}
              onChange={event => { setPrompt(event.target.value); setLayoutError('') }} />
            <Button key="generate" variant="outline" size="sm" type="submit" disabled={working}
              title={ai.keySource ? `使用 ${ai.model} 重新排版，保留原文` : '先设置文字模型 API Key'}>
              <Sparkles size={15} />AI 重新排版
            </Button>
          </>}
        </form>
        {layoutError && <p role="alert">{layoutError}</p>}
        <SegmentedControl aria-label="阅读方式" value={activeMode}
          items={interactions.map(item => ({ value: item.id, label: item.label, disabled: working || (!article.count && !article.images.length && !article.questions && item.id !== 'static') }))}
          onValueChange={next => { setMode(next as Interaction); setError('') }} />
        <p>{article.count ? selected.hint : ''}{!!article.questions && `含 ${article.questions} 组问答。`}{article.galleries > 0 && `连续配图已组成 ${article.galleries} 组横滑图册。`}{activeMode !== 'static' && '请在手机预览，若交互失效可切换静态版。'}</p>
        <label className="publication-include">
          <input type="checkbox" disabled={working} checked={includeHeading}
            onChange={event => { setIncludeHeading(event.target.checked); setLinks(''); setBindings(undefined); setError('') }} />
          复制时带上标题和封面
        </label>
        <Button disabled={working} onClick={() => run('copy')}><Copy size={16} />复制公众号排版</Button>
        <div className="publication-row publication-actions">
          <Button size="sm" variant="outline" disabled={working} onClick={() => run('title')}>复制标题</Button>
          <Button size="sm" variant="outline" disabled={working} title={article.summary} onClick={() => run('summary')}>复制摘要</Button>
        </div>
        {article.images.length > 0 && <details>
          <summary>微信配图 · {bindings ? '已绑定 ' : ''}{article.images.length} 张</summary>
          <p>如粘贴后缺图，请先将原图按顺序上传到公众号草稿，再复制图片并粘贴到下方。绑定仅用于本次复制，预览和 HTML 保留原图。</p>
          <ol>{article.images.map((name, index) => <li key={index}>{name}</li>)}</ol>
          <Textarea aria-label="微信配图地址" rows={3} disabled={working} value={links} placeholder="粘贴图片或微信图片网址，每行一条"
            onChange={event => { setLinks(event.target.value); setBindings(undefined); setError('') }}
            onPaste={event => {
              const template = document.createElement('template')
              template.innerHTML = event.clipboardData.getData('text/html')
              const urls = Array.from(template.content.querySelectorAll('img'), img => img.getAttribute('data-src') || img.getAttribute('src')).filter(Boolean)
              if (!urls.length) return
              event.preventDefault()
              setLinks(urls.join('\n'))
              setBindings(undefined)
              setError('')
            }} />
          <div className="publication-row">
            <Button variant="outline" size="sm" disabled={working || !links.trim()} onClick={bind}>按顺序绑定</Button>
            <Button variant="ghost" size="sm" disabled={working || !links} onClick={() => { setLinks(''); setBindings(undefined); setError('') }}>恢复原图</Button>
          </div>
        </details>}
      </>}
      {(!article || error) && <p className="editor-form-error" role="alert">{error || '文章排版失败，请检查 Markdown 内容。'}</p>}
      <div className="publication-files">
        {activeMode !== 'static' && <p>交互式 HTML 支持章节折叠、图片放大和重新复制排版。</p>}
        {article?.linked && <p>外链图片需要联网加载。离线分享前，请将图片导入素材库并重新插入。</p>}
        {article && <Button variant="outline" disabled={working} onClick={() => run('html')}>
          <ArrowDownToLine size={16} />保存{activeMode === 'static' ? '静态' : '交互式'} HTML
        </Button>}
        <Button variant="ghost" size="sm" disabled={working} onClick={() => run('md')}><FileText size={15} />Markdown 文件</Button>
      </div>
    </section>
    <section className="publication-page">
      <div className="publication-row"><strong>正文预览</strong>
        {activeMode !== 'static' && <Button size="sm" variant="ghost" onClick={() => { setReset(n => n + 1); preview.current?.scrollTo(0, 0) }}>
          <RotateCcw size={14} />重置互动
        </Button>}
      </div>
      <div ref={preview} className="publication-preview scrollbar">
        {article && <div key={reset} dangerouslySetInnerHTML={{ __html: article.html }} />}
      </div>
    </section>
    {settings && <Dialog title="智能体设置" onClose={() => setSettings(false)}>
      <ModelSettings settings={ai} image={false} onSaved={saved => {
        onSettingsSaved(saved)
        setSettings(false)
      }} />
    </Dialog>}
  </div>
}
