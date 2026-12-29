import { Surface, Toast, Spinner } from '@/components/ui/liquid'
import { ModelSettings } from './model-controls'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ArrowDownToLine, ArrowRight, Check, ChevronDown, ChevronRight, CloudOff,
  Eye, FileText, Folder, FolderOpen, History, Images, LayoutTemplate, LoaderCircle, PanelLeft, Upload,
  Plus, Presentation, Search, Settings2, Sparkles,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ArticleEditor, type ArticleEditorHandle, type ArticleMode } from './editor'
import { Dialog } from './dialog'
import { DocumentList } from './document-list'
import { PanelResizeHandle, storedPanelWidth } from './panel-resize-handle'
import { MediaImport, MediaLibrary } from './media-library'
import { addLocalMaterial, addRemoteMaterial, droppedImageURL, hasMaterial } from '@/lib/media'
import { SlideEditor, type SlideEditorHandle } from './slides'
import { PresentationPlayer } from './presentation'
import { RevisionCanvas } from './revision-canvas'
import { VersionHistory } from './versions'
import { Assistant, type Ask } from './assistant'
import { ArticleExport } from './article-export'
import { exportDoc, stagedRequest } from '@/lib/export'
import { liveProposal, watchAgent } from '@/lib/agent'
import { revisionBase, type Revision } from '@/lib/revision'
import { docTitle, DraftQueue, rpc, themes, type Doc, type Kind, type Message, type Project, type Workbench } from '@/lib/studio'

type ModalName = 'create' | 'project' | 'search' | 'theme' | 'export' | 'settings' | 'versions' | 'media'
type SaveStatus = { state: 'saving' | 'saved' | 'error'; message?: string }
type Selection = { project: string; doc: string }
type MarkdownImport = { project: string; document: Doc; warnings: string[] }

function errorMessage(error: unknown) { return error instanceof Error ? error.message : '操作失败，请重试' }

export function Studio() {
  const [data, setData] = useState<Workbench>()
  const [imageSettings, setImageSettings] = useState(false)
  const [initialError, setInitialError] = useState('')
  const [current, setCurrent] = useState<Selection>({ project: '', doc: '' })
  const activeDocument = useRef(current.doc)
  activeDocument.current = current.doc
  const [sidebar, setSidebar] = useState(true)
  const [sidebarWidth, setSidebarWidth] = useState(() => storedPanelWidth('sidebar'))
  const [assistantWidth, setAssistantWidth] = useState(() => storedPanelWidth('assistant'))
  const [showMedia, setShowMedia] = useState(false)
  const articleEditor = useRef<ArticleEditorHandle>(null)
  const slideEditor = useRef<SlideEditorHandle>(null)
  const [mediaRefresh, setMediaRefresh] = useState(0)
  const newReferences = useRef(new Set<string>())
  const importing = useRef(false)
  const checkingOpen = useRef(false)
  const openTarget = useRef('')
  openTarget.current = current.project
  const [assistant, setAssistant] = useState(true)
  const [articleMode, setArticleMode] = useState<ArticleMode>('edit')
  const [slideIndex, setSlideIndex] = useState(0)
  const [selection, setSelection] = useState('')
  const [modal, setModal] = useState<ModalName | null>(null)
  const [search, setSearch] = useState('')
  const [exportError, setExportError] = useState('')
  const [notice, setNotice] = useState('')
  const [working, setWorking] = useState(false)
  const [saving, setSaving] = useState<Record<string, SaveStatus>>({})
  const [pending, setPending] = useState<{ project: string; doc: string; ask: Ask; text: string; revision?: Revision }>()
  const [selectedRevision, setSelectedRevision] = useState<string>()
  const [playing, setPlaying] = useState(false)
  const [conversations, setConversations] = useState<Record<string, { more: boolean; loading: boolean }>>({})
  const histories = useRef(new Set<string>())
  const [stopping, setStopping] = useState(false)
  const [resolving, setResolving] = useState(false)
  const dataRef = useRef<Workbench | undefined>(undefined)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const drafts = useRef<DraftQueue | undefined>(undefined)
  if (!drafts.current) drafts.current = new DraftQueue((id, state, error) => {
    setSaving((previous) => ({ ...previous, [id]: { state, message: error ? errorMessage(error) : undefined } }))
    if (state === 'saved' && newReferences.current.delete(id)) setMediaRefresh(value => value + 1)
  })
  const saveQueue = drafts.current
  const project = data?.projects.find((p) => p.id === current.project)
  const doc = project?.documents.find((d) => d.id === current.doc)
  const status = doc ? saving[doc.id] : undefined
  const readyRevision = doc?.messages.find((message) => message.id === selectedRevision && message.status === 'pending')
    || doc?.messages.slice().reverse().find((message) => message.status === 'pending' && message.proposal)
  const liveRevision = pending?.doc === doc?.id && pending?.revision
    ? { ...pending.revision, proposal: liveProposal(pending.text) } : undefined
  const canvasRevision = liveRevision || readyRevision
  const isPreview = articleMode === 'preview'
  const wordCount = doc?.body.match(/[\p{Script=Han}]|[^\s\p{P}\p{S}\p{Script=Han}]+/gu)?.length ?? 0

  function updateData(transform: (value: Workbench) => Workbench) {
    if (!dataRef.current) return
    dataRef.current = transform(dataRef.current)
    setData(dataRef.current)
  }

  function notify(message: string) {
    setNotice(message)
    clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(''), 4200)
  }

  function select(project: string, doc = '') {
    const next = { project, doc }
    setCurrent(next)
    setSelectedRevision(undefined)
    try { localStorage.setItem('omnimind-selection', JSON.stringify(next)) } catch { /* optional preference */ }
    setArticleMode('edit')
    setSlideIndex(0)
    setSelection('')
  }

  async function finishImport(result: MarkdownImport) {
    if (!dataRef.current?.projects.some((item) => item.id === result.project)) {
      const fresh = await rpc<Workbench>('studio.load')
      updateData((current) => ({ ...current, projects: [...current.projects,
        ...fresh.projects.filter((item) => item.id === result.project && !current.projects.some((old) => old.id === item.id))] }))
    }
    updateData((current) => ({ ...current, projects: current.projects.map((item) =>
      item.id === result.project && !item.documents.some((old) => old.id === result.document.id)
        ? { ...item, documents: [...item.documents, result.document] } : item) }))
    select(result.project, result.document.id)
    setMediaRefresh((value) => value + 1)
    if (result.warnings.length) {
      notify(`Markdown 已导入，以下图片无法加载：${result.warnings.slice(0, 3).join('、')}`)
    } else notify('已导入 Markdown 和关联图片')
  }

  async function importMarkdown(method: 'markdown.open' | 'markdown.pending') {
    const active = method === 'markdown.pending' ? checkingOpen : importing
    if (active.current || importing.current || !dataRef.current) return
    active.current = true
    try {
      if (method === 'markdown.open') {
        await rpc('markdown.open')
        return
      }
      const result = await rpc<MarkdownImport | null>(method, { project: openTarget.current })
      if (result) await finishImport(result)
    } catch (error) { notify(errorMessage(error)) }
    finally { active.current = false }
  }

  useEffect(() => {
    if (!data) return
    void importMarkdown('markdown.pending')
    const timer = window.setInterval(() => { void importMarkdown('markdown.pending') }, 1400)
    return () => window.clearInterval(timer)
  }, [!!data])

  useEffect(() => {
    function over(event: DragEvent) {
      const transfer = event.dataTransfer
      if (transfer && hasMaterial(transfer)) {
        if (!event.defaultPrevented) transfer.dropEffect = 'none'
        return
      }
      if (transfer?.types.includes('Files') || transfer?.types.includes('text/html')) event.preventDefault()
    }
    async function drop(event: DragEvent) {
      const transfer = event.dataTransfer
      if (!transfer || event.defaultPrevented) return
      if (hasMaterial(transfer)) {
        // Never navigate to a material URL or paste it into unrelated inputs.
        event.preventDefault()
        return
      }
      if (!openTarget.current) return
      const files = Array.from(transfer.files).filter((file) => file.type.startsWith('image/'))
      const external = files.length ? '' : droppedImageURL(transfer)
      if (!files.length && !external) return
      event.preventDefault()
      const project = openTarget.current
      try {
        for (const file of files) await addLocalMaterial(project, file)
        if (external) await addRemoteMaterial(project, external)
        if (openTarget.current === project) { setSidebar(true); setShowMedia(true) }
        notify('图片已添加到项目素材库')
      } catch (error) { notify(errorMessage(error)) }
      finally { setMediaRefresh((value) => value + 1) }
    }
    document.addEventListener('dragover', over)
    document.addEventListener('drop', drop)
    return () => {
      document.removeEventListener('dragover', over)
      document.removeEventListener('drop', drop)
    }
  }, [])

  async function load() {
    setInitialError('')
    try {
      const loaded = await rpc<Workbench>('studio.load')
      dataRef.current = loaded
      setData(loaded)
      let last: Selection | undefined
      try { last = JSON.parse(localStorage.getItem('omnimind-selection') || 'null') } catch { /* use first available project */ }
      const project = loaded.projects.find((p) => p.id === last?.project) || loaded.projects[0]
      if (project) {
        const doc = project.documents.find((d) => d.id === last?.doc) || project.documents[0]
        select(project.id, doc?.id)
      }
    } catch (error) { setInitialError(errorMessage(error)) }
  }

  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (current.doc && current.project && !histories.current.has(current.doc)) {
      void loadConversation(current.project, current.doc)
    }
  }, [current.project, current.doc])
  useEffect(() => {
    function keys(event: KeyboardEvent) {
      if (!event.metaKey && !event.ctrlKey) return
      if (event.target instanceof Element && event.target.closest('dialog')) return
      if (event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearch('')
        setModal('search')
      }
      if (event.key.toLowerCase() === 'o') {
        event.preventDefault()
        void importMarkdown('markdown.open')
      }
      if (event.key.toLowerCase() === 'n') {
        event.preventDefault()
        setModal(current.project ? 'create' : 'project')
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [current.project])
  useEffect(() => {
    function close(event: BeforeUnloadEvent) {
      if (Object.values(saving).some((status) => status.state !== 'saved')) event.preventDefault()
    }
    window.addEventListener('beforeunload', close)
    return () => window.removeEventListener('beforeunload', close)
  }, [saving])

  function updateDoc(projectId: string, id: string, transform: (d: Doc) => Doc) {
    updateData((value) => ({ ...value, projects: value.projects.map((p) => p.id === projectId
      ? { ...p, documents: p.documents.map((d) => d.id === id ? transform(d) : d) } : p) }))
  }

  async function loadConversation(projectId: string, id: string, before = '') {
    if (conversations[id]?.loading) return
    setConversations((value) => ({ ...value, [id]: { more: !!value[id]?.more, loading: true } }))
    try {
      const page = await rpc<{ messages: Message[]; more: boolean }>('document.messages', { project: projectId, id, before })
      if (!dataRef.current?.projects.find(p => p.id === projectId)?.documents.some(d => d.id === id)) return
      updateDoc(projectId, id, (doc) => {
        const known = new Set(doc.messages.map((message) => message.id))
        return { ...doc, messages: [...page.messages.filter((message) => !known.has(message.id)), ...doc.messages] }
      })
      histories.current.add(id)
      setConversations((value) => ({ ...value, [id]: { more: page.more, loading: false } }))
    } catch (error) {
      setConversations((value) => ({ ...value, [id]: { more: true, loading: false } }))
      notify(errorMessage(error))
    }
  }

  function edit(patch: Partial<Doc>) {
    if (!doc || !project || resolving || canvasRevision) return
    const current = dataRef.current?.projects.find((p) => p.id === project.id)?.documents.find((d) => d.id === doc.id)
    if (!current) return
    const addedMedia = (text: string | undefined, previous: string) =>
      text?.match(/\/generated-media\/[a-f0-9]{24}/g)?.some(url => !previous.includes(url))
    if (addedMedia(patch.body, current.body) || patch.slides?.some((slide, i) => {
      const previous = current.slides[i]
      return slide !== previous && (addedMedia(slide.body, previous?.body ?? '') ||
        slide.elements?.some(el => el.kind === 'image' && el.value?.startsWith('/generated-media/') &&
          !previous?.elements?.some(old => old.value === el.value)))
    })) {
      newReferences.current.add(doc.id)
    }
    const next = { ...current, ...patch, updated: new Date().toISOString() }
    updateDoc(project.id, doc.id, () => next)
    saveQueue.queue(project.id, next)
  }

  async function createProject(name: string) {
    if (!name.trim() || working) return
    setWorking(true)
    try {
      const created = await rpc<Project>('project.create', { name })
      updateData((value) => ({ ...value, projects: [...value.projects, created] }))
      select(created.id)
      setModal(null)
      notify('已创建项目')
    } catch (error) { notify(errorMessage(error)) }
    finally { setWorking(false) }
  }

  async function create(kind: Kind) {
    if (!project || working) return
    setWorking(true)
    try {
      const created = await rpc<Doc>('document.create', { project: project.id, kind })
      updateData((value) => ({ ...value, projects: value.projects.map((p) => p.id === project.id
        ? { ...p, documents: [...p.documents, created] } : p) }))
      select(project.id, created.id)
      setModal(null)
    } catch (error) { notify(errorMessage(error)) }
    finally { setWorking(false) }
  }

  async function deleteDocument(projectId: string, id: string) {
    if (pending?.doc === id || (resolving && id === activeDocument.current)) {
      throw new Error('这份作品正在处理，请等任务结束后再删除。')
    }
    await saveQueue.remove(projectId, id)
    const documents = dataRef.current?.projects.find(p => p.id === projectId)?.documents ?? []
    const index = documents.findIndex(d => d.id === id)
    updateData(value => ({ ...value, projects: value.projects.map(p => p.id === projectId
      ? { ...p, documents: p.documents.filter(d => d.id !== id) } : p) }))
    if (activeDocument.current === id && openTarget.current === projectId) {
      select(projectId, documents[index + 1]?.id ?? documents[index - 1]?.id)
    }
    histories.current.delete(id)
    newReferences.current.delete(id)
    setConversations(value => { const next = { ...value }; delete next[id]; return next })
    setSaving(value => { const next = { ...value }; delete next[id]; return next })
    notify('作品已删除')
  }

  async function send(ask: Ask) {
    if (!doc || !project || pending || resolving) return
    const key = { project: project.id, id: doc.id }
    try {
      const target = doc.kind === 'slides' ? (ask.scope === 'deck' ? 'deck' : 'slide') : selection && ask.mode === 'edit' ? 'selection' : 'article'
      const revision: Revision = {
        id: 'stream', live: true, target, slide: slideIndex, text: '',
        base: target === 'selection' ? selection : revisionBase(doc, target, slideIndex),
      }
      setPending({ project: project.id, doc: doc.id, ask, text: '', revision: ask.mode === 'edit' ? revision : undefined })
      await saveQueue.flush(doc.id)
      await stagedRequest('agent.run', { ...key, ...ask, selection, slide: slideIndex })
      const read = () => watchAgent(key, (frame) => setPending((current) => current?.doc === doc.id
        ? { ...current, text: frame.replace ? frame.text : current.text + frame.text } : current))
      const job = await read().catch(read)
      if (job.error) throw new Error(job.error)
      updateDoc(project.id, doc.id, (d) => ({
        ...d, messages: [...d.messages.filter((message) => message.id !== job.reply.user.id && message.id !== job.reply.assistant.id),
          job.reply.user, job.reply.assistant],
      }))
      if (job.reply.assistant.proposal?.includes('/generated-media/')) setMediaRefresh((value) => value + 1)
      if (job.reply.assistant.status === 'pending') await resolve(job.reply.assistant.id, true)
      if (job.reply.assistant.status === 'error') notify(job.reply.assistant.text)
    } catch (error) { notify(errorMessage(error)) }
    finally { setPending(undefined); setStopping(false) }
  }

  async function stop() {
    if (!pending || stopping) return
    setStopping(true)
    try {
      if (!await rpc<boolean>('agent.stop', { project: pending.project, id: pending.doc })) setStopping(false)
    } catch (error) { notify(errorMessage(error)); setStopping(false) }
  }

  async function resolve(message: string, apply: boolean) {
    if (!doc || !project || resolving) return
    setResolving(true)
    try {
      await saveQueue.flush(doc.id)
      const next = await rpc<Doc>('revision.resolve', { project: project.id, id: doc.id, message, apply })
      updateDoc(project.id, doc.id, (old) => {
        const messages = old.messages.map((item) => next.messages.find((value) => value.id === item.id) || item)
        return { ...old, body: next.body, slides: next.slides, updated: next.updated, messages }
      })
      if (activeDocument.current === doc.id) setSelectedRevision(undefined)
      if (apply && activeDocument.current === doc.id) {
        setSelection('')
        if (doc.kind === 'slides') setSlideIndex((index) => Math.max(0, Math.min(index, next.slides.length - 1)))
      }
      notify(apply ? '已应用修改' : '已忽略修改')
    } catch (error) { notify(errorMessage(error)) }
    finally { setResolving(false) }
  }

  async function showVersions() {
    if (!doc || resolving) return
    try {
      await saveQueue.flush(doc.id)
      setModal('versions')
    } catch (error) { notify(errorMessage(error)) }
  }

  async function restore(version: number) {
    if (!doc || !project || resolving || pending?.doc === doc.id) return
    setResolving(true)
    try {
      await saveQueue.flush(doc.id)
      const previous = await rpc<Doc>('version.restore', { project: project.id, id: doc.id, version })
      updateDoc(project.id, doc.id, (current) => ({ ...previous, messages: current.messages }))
      setSelection('')
      setSelectedRevision(undefined)
      setSlideIndex(0)
      setModal(null)
      setMediaRefresh(value => value + 1)
      notify('已恢复版本')
    } catch (error) { notify(errorMessage(error)) }
    finally { setResolving(false) }
  }

  function present() {
    if (!doc?.slides.length) return
    if (!data?.desktop && !document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => {})
    }
    setPlaying(true)
  }

  function showSettings(image = false) {
    setNotice('')
    setImageSettings(image)
    setModal('settings')
  }

  async function downloadDeck() {
    if (!doc || working) return
    setExportError('')
    setWorking(true)
    try {
      if (await exportDoc(doc, 'pptx', !!data?.desktop)) notify('已导出作品')
    } catch (error) { setExportError(errorMessage(error)) }
    finally { setWorking(false) }
  }

  if (!data) return <div className="loading-screen">
    <img className="brand-mark" src="/omnimind-icon.png" alt="" width={36} height={36} />
    <h1>omnimind</h1>
    {initialError ? <><p>{initialError}</p><Button onClick={load}>重新连接</Button></> : <Spinner aria-label="正在加载工作台" />}
  </div>

  const matched = data.projects.flatMap((p) => p.documents
    .filter((d) => `${d.title} ${p.name} ${d.body} ${d.slides.map((page) => page.title + page.body).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()))
    .map((d) => ({ project: p, doc: d }))).slice(0, 30)
  const modalTitles: Record<ModalName, string> = {
    create: '新建作品', project: '新建项目', search: '搜索作品', theme: '选择版式', export: '导出作品', settings: '智能体设置', versions: '版本历史', media: '导入图片',
  }

  return <div className={`studio ${data.desktop ? 'native-window' : ''} ${sidebar ? '' : 'sidebar-hidden'} ${assistant ? 'with-assistant' : ''}`}
    style={{
      '--window-inset': `${data.topInset || 38}px`,
      '--nav-preferred': sidebarWidth === undefined ? undefined : `${sidebarWidth}px`,
      '--assistant-preferred': assistantWidth === undefined ? undefined : `${assistantWidth}px`,
      '--sidebar-offset': `${data.sidebarOffset || 84}px`,
    } as CSSProperties}>
    <header className="window-bar">
      <Button variant="ghost" size="icon" className="sidebar-toggle"
        aria-label={sidebar ? '收起项目侧栏' : '打开项目侧栏'}
        aria-expanded={sidebar} aria-controls="project-sidebar"
        title={sidebar ? '收起项目侧栏' : '打开项目侧栏'}
        onClick={() => setSidebar((visible) => !visible)}><PanelLeft size={17} /></Button>
      <div className="brand"><img className="brand-mark" src="/omnimind-icon.png" alt="" width={25} height={25} /><strong>omnimind</strong></div>
    </header>
    {sidebar && <Surface id="project-sidebar" className="sidebar" role="complementary" aria-label="项目导航">
      <div className="sidebar-actions">
        <Button className="new-work-button" onClick={() => setModal(project ? 'create' : 'project')}><Plus size={17} /> 新建作品 <kbd>⌘ N</kbd></Button>
        <Button variant="ghost" size="sm" className="sidebar-search" type="button" onClick={() => void importMarkdown('markdown.open')}><Upload size={16} /><span>导入 Markdown</span><kbd>⌘ O</kbd></Button>
        <Button variant="ghost" size="sm" className="sidebar-search" type="button" onClick={() => { setSearch(''); setModal('search') }}><Search size={16} /><span>搜索作品</span><kbd>⌘ K</kbd></Button>
      </div>
      <div className="sidebar-content scrollbar">
        <div className="section-label">项目<Button variant="ghost" size="icon" title="新建项目" aria-label="新建项目" onClick={() => setModal('project')}><Plus size={16} /></Button></div>
        {data.projects.map((p) => {
          const active = p.id === project?.id
          return <div key={p.id} className="project-group">
            <Button variant="ghost" size="sm" type="button" className={`project-row ${active ? 'expanded' : ''}`}
              aria-expanded={active} title={p.name} onClick={() => select(p.id, p.documents[0]?.id)}>
              {active ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              {active ? <FolderOpen size={17} /> : <Folder size={17} />}<span>{p.name}</span>
            </Button>
            {active && <DocumentList project={p} active={doc?.id}
              onSelect={id => select(p.id, id)} onCreate={() => setModal('create')}
              onDelete={id => deleteDocument(p.id, id)} />}
          </div>
        })}
        {project && <div className="sidebar-media">
          <div className="media-heading">
            <Button variant="ghost" size="sm" type="button" className="project-row" aria-expanded={showMedia} onClick={() => setShowMedia((open) => !open)}>
              {showMedia ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<Images size={16} /><span>项目素材库</span>
            </Button>
            <Button variant="ghost" size="icon" title="导入图片" aria-label="导入图片" aria-haspopup="dialog" onClick={() => setModal('media')}><Plus size={16} /></Button>
          </div>
          {showMedia && <MediaLibrary key={project.id} project={project.id} refresh={mediaRefresh} target={doc?.kind}
            onInsert={doc && !isPreview && !resolving && !canvasRevision ? (item) => {
              if (doc.kind === 'slides') {
                if (!slideEditor.current?.insertImage(item)) notify('当前页无法插入图片，请检查编辑状态和元素数量')
              } else if (!articleEditor.current?.insertImage(item)) notify('当前光标位置不适合插入图片，请在正文中重新选择位置')
            } : undefined} />}
        </div>}
      </div>
      <div className="sidebar-footer">
        <Button variant="ghost" size="sm" type="button" onClick={() => showSettings()}><Settings2 size={16} /> 智能体设置</Button>
      </div>
    </Surface>}
    {sidebar && <PanelResizeHandle panel="sidebar" panelId="project-sidebar" width={sidebarWidth} onWidth={setSidebarWidth} />}
    <Surface className="main-panel" role="main">
      <header className="work-topbar">
        <nav className="breadcrumbs" aria-label="当前位置">
          <span>{project?.name || '工作空间'}</span>{doc && <><ChevronRight size={13} /><strong title={docTitle(doc)}>{docTitle(doc)}</strong></>}
        </nav>
        <div className="topbar-right">
          {doc && <>
            <Button variant="ghost" size="sm" aria-pressed={isPreview} onClick={() => { setSelection(''); setArticleMode(isPreview ? 'edit' : 'preview') }} title={isPreview ? '返回编辑' : '预览'}><Eye size={16} /><span>{isPreview ? '编辑' : '预览'}</span></Button>
            <Button variant="ghost" size="sm" disabled={!!pending && pending.doc === doc.id} onClick={showVersions} title="版本历史" aria-label="版本历史"><History size={16} /><span>版本</span></Button>
            <Button variant="ghost" size="sm" onClick={() => setModal('theme')} title="排版"><LayoutTemplate size={16} /><span>排版</span></Button>
            <Button variant="outline" size="sm" className="export-button" onClick={() => { setExportError(''); setNotice(''); setModal('export') }}><ArrowDownToLine size={16} /> 导出</Button>
          </>}
          {!assistant && <Button variant="ghost" size="icon" title="打开创作助手" aria-label="打开创作助手" onClick={() => setAssistant(true)}><Sparkles size={18} /></Button>}
        </div>
      </header>
      {doc && canvasRevision && <RevisionCanvas key={canvasRevision.id} doc={doc} revision={canvasRevision}
        resolving={resolving} onApply={(id) => resolve(id, true)} onDismiss={(id) => resolve(id, false)} />}
      <div className="editor-shell" hidden={!!canvasRevision}>
      {!doc ? <div className="empty-project"><img className="brand-mark" src="/omnimind-icon.png" alt="" width={44} height={44} /><h1>{project?.name || '工作空间'}</h1><p>{project ? '在这个项目中创建第一份作品。' : '创建项目来组织文章和演示文稿。'}</p><Button onClick={() => setModal(project ? 'create' : 'project')}><Plus size={16} /> {project ? '新建作品' : '新建项目'}</Button></div>
        : doc.kind === 'article'
          ? <ArticleEditor ref={articleEditor} key={doc.id} doc={doc} project={current.project} mode={articleMode} locked={resolving || !!canvasRevision} onChange={edit} onSelection={setSelection} onMode={(mode) => { setSelection(''); setArticleMode(mode) }} />
          : <SlideEditor ref={slideEditor} key={doc.id} doc={doc} project={current.project} preview={isPreview} locked={resolving || !!canvasRevision} index={slideIndex} onChange={edit} onIndex={setSlideIndex} onPresent={present} />}
      </div>
      <footer className="work-status">
        <span>{doc ? doc.kind === 'article' ? 'Markdown' : '演示文稿' : '项目工作空间'}</span>
        {doc && <><span className="status-dot" /><span>{doc.kind === 'article' ? `${wordCount} 字` : `${slideIndex + 1} / ${doc.slides.length} 页`}</span></>}
        <div className="save-status" role="status">{status?.state === 'error'
          ? <Button variant="ghost" size="sm" type="button" className="save-error" onClick={() => doc && void saveQueue.flush(doc.id).catch((error) => notify(errorMessage(error)))} title={status.message}><CloudOff size={14} /> 保存失败 · 重试</Button>
          : status?.state === 'saving' ? <><LoaderCircle size={14} className="spinning" /> 保存中</> : <><Check size={14} /> 已保存到本机</>}</div>
      </footer>
    </Surface>
    {assistant && <Assistant ai={data.ai} doc={doc} selection={selection} slide={slideIndex} pending={pending?.doc === doc?.id ? pending : undefined} stopping={stopping}
      busy={!!pending || resolving} reviewing={resolving} onSend={send} onStop={stop} onResolve={resolve}
      hasEarlier={!!doc && !!conversations[doc.id]?.more} loadingHistory={!!doc && !!conversations[doc.id]?.loading}
      onEarlier={() => { if (doc && project) void loadConversation(project.id, doc.id, doc.messages[0]?.id) }}
      onReview={setSelectedRevision} onClose={() => setAssistant(false)}
      onSettings={showSettings} onClearSelection={() => setSelection('')} />}
    {assistant && <PanelResizeHandle panel="assistant" panelId="workbench-assistant" width={assistantWidth} onWidth={setAssistantWidth} />}
    {playing && doc?.kind === 'slides' && <PresentationPlayer doc={doc} initialIndex={slideIndex} desktop={data.desktop}
      onClose={(index) => { setSlideIndex(index); setPlaying(false) }} />}
    {modal && <Dialog key={modal} title={modalTitles[modal]} notice={notice} onClose={() => setModal(null)}>
      {modal === 'media' && project && <MediaImport key={project.id} project={project.id} onImported={(items) => {
        if (openTarget.current !== project.id) return
        setShowMedia(true)
        setModal(current => current === 'media' ? null : current)
        notify(`已导入 ${items.length} 张图片`)
      }} />}
      {modal === 'versions' && project && doc && <VersionHistory project={project.id} doc={doc}
        restoring={resolving || pending?.doc === doc.id} onRestore={restore} />}
      {modal === 'create' && <div className="modal-content choice-list">
        <Button variant="ghost" size="sm" type="button" disabled={working} onClick={() => create('article')}><span className="choice-icon"><FileText size={21} /></span><span><strong>Markdown 文章</strong><small>富文本创作与公众号排版</small></span><ArrowRight size={17} /></Button>
        <Button variant="ghost" size="sm" type="button" disabled={working} onClick={() => create('slides')}><span className="choice-icon"><Presentation size={21} /></span><span><strong>演示文稿</strong><small>逐页设计并导出为 PowerPoint</small></span><ArrowRight size={17} /></Button>
      </div>}
      {modal === 'project' && <form className="modal-content project-form" onSubmit={(event) => {
        event.preventDefault()
        void createProject(new FormData(event.currentTarget).get('name')?.toString() || '')
      }}>
        <label htmlFor="project-name">项目名称</label><Input id="project-name" name="name" placeholder="例如：十二月专题" maxLength={80} required autoFocus />
        <Button type="submit" disabled={working}>创建项目</Button>
      </form>}
      {modal === 'search' && <div className="modal-content">
        <Input aria-label="搜索作品" placeholder="搜索标题、正文或项目名称" value={search} autoFocus onChange={(event) => setSearch(event.currentTarget.value)} />
        <div className="search-results scrollbar">{matched.length ? matched.map(({ project, doc }) => <Button variant="ghost" size="sm" key={doc.id} type="button" onClick={() => { select(project.id, doc.id); setModal(null) }}>
          {doc.kind === 'article' ? <FileText size={17} /> : <Presentation size={17} />}<span>{docTitle(doc)}<small>{project.name}</small></span>
        </Button>) : <p>没有匹配的作品。</p>}</div>
      </div>}
      {modal === 'theme' && doc && <div className="modal-content choice-list themes-list">
        {themes.map((theme) => <Button variant="ghost" size="sm" type="button" key={theme.id} aria-pressed={theme.id === doc.theme} onClick={() => { edit({ theme: theme.id }); setModal(null) }}>
          <span className="theme-swatch" style={{ background: '#' + theme.background, color: '#' + theme.ink, borderColor: '#' + theme.accent }}>文</span>
          <span><strong>{theme.name}</strong><small>{theme.description}</small></span>{theme.id === doc.theme && <Check size={18} />}
        </Button>)}
      </div>}
      {modal === 'export' && doc && project && (doc.kind === 'article'
        ? <ArticleExport key={doc.id} doc={doc} project={project.id} desktop={data.desktop} notify={notify}
            ai={data.ai} onSettingsSaved={ai => updateData(value => ({ ...value, ai }))} flush={() => saveQueue.flush(doc.id)} />
        : <div className="modal-content choice-list">
          {exportError && <p className="editor-form-error" role="alert">{exportError}</p>}
          <Button variant="ghost" size="sm" type="button" disabled={working} onClick={downloadDeck}><span className="choice-icon"><Presentation size={21} /></span><span><strong>PowerPoint 文件</strong><small>.pptx · 可编辑</small></span><ArrowDownToLine size={16} /></Button>
        </div>)}
      {modal === 'settings' && <ModelSettings settings={data.ai} image={imageSettings} onSaved={ai => {
        updateData(value => ({ ...value, ai }))
        setModal(null)
        notify('已保存 OmniX 设置')
      }} />}
    </Dialog>}
    <Toast open={!!notice && !modal} duration={0} closeLabel="关闭提示"
      onOpenChange={(open) => { if (!open) setNotice('') }} className="studio-toast">{notice}</Toast>
  </div>
}
