import { Surface, SegmentedControl, Textarea, Select } from '@/components/ui/liquid'
import { useEffect, useRef, useState } from 'react'
import { ArrowDownRight, ArrowUp, Check, Paperclip, FileText, PanelRightClose, PenLine, Presentation, Sparkles, Square, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { effortLabels, ModelControls, type AssistantMode } from './model-controls'
import { acceptedFiles, parseAttachment, type Attachment } from '@/lib/attachments'
import { ArticleBrowser, type ArticlePage } from './article-browser'
import { docTitle, type AISettings, type Doc, type Message } from '@/lib/studio'
import { liveProposal } from '@/lib/agent'
import { markdownHTML } from '@/lib/markdown'

export type Ask = { prompt: string; reference?: string; mode: AssistantMode; attachments: Attachment[]; scope?: 'slide' | 'deck' }
type Props = {
  doc: Doc | undefined
  ai: AISettings
  selection: string
  slide: number
  pending?: { ask: Ask; text: string }
  stopping: boolean
  busy: boolean
  reviewing: boolean
  onSend: (ask: Ask) => void
  onStop: () => void
  onResolve: (message: string, apply: boolean) => void
  hasEarlier: boolean
  loadingHistory: boolean
  onEarlier: () => void
  onReview: (message: string) => void
  onClose: () => void
  onSettings: (image?: boolean) => void
  onClearSelection: () => void
}

function MarkdownText({ text }: { text: string }) {
  return <div className="chat-markdown" dangerouslySetInnerHTML={{ __html: markdownHTML(text, true) }} />
}

function Revision({ message, locked, onResolve, onReview }: { message: Message; locked: boolean; onResolve: Props['onResolve']; onReview: Props['onReview'] }) {
  return <div className="revision-card">
    <div className="revision-label"><PenLine size={14} /> 修改记录
      {message.status === 'applied' && <span><Check size={13} /> 已应用</span>}
      {message.status === 'dismissed' && <span>已忽略</span>}
    </div>
    <details>
      <summary>{message.target === 'selection' ? '预览选区改写' : message.target === 'slide' ? '预览幻灯片改写' : message.target === 'deck' ? '预览整份演示改写' : '预览全文改写'}</summary>
      <div className="revision-text">
        <span>修改前</span><MarkdownText text={message.base || '空白'} />
        <span>修改后</span><MarkdownText text={message.proposal || ''} />
      </div>
    </details>
    {message.status === 'pending' && <div className="revision-actions">
      <Button size="sm" variant="ghost" disabled={locked} onClick={() => onReview(message.id)}>在画布查看</Button>
      <Button size="sm" variant="outline" disabled={locked} onClick={() => onResolve(message.id, false)}>忽略</Button>
      <Button size="sm" disabled={locked} onClick={() => onResolve(message.id, true)}><Check size={14} /> 应用修改</Button>
    </div>}
  </div>
}

export function Assistant({ doc, ai, selection, slide, pending, stopping, busy, reviewing, onSend, onStop, onResolve, hasEarlier, loadingHistory, onEarlier, onReview, onClose, onSettings, onClearSelection }: Props) {
  const [tab, setTab] = useState<'chat' | 'revisions' | 'browser'>('chat')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [fileError, setFileError] = useState('')
  const [parsing, setParsing] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const batch = useRef(0)

  async function attach(files: File[]) {
    if (parsing || !doc || !files.length) return
    if (files.length + attachments.length > 5) return setFileError('每次最多添加 5 个附件')
    const token = ++batch.current
    setParsing(true)
    setFileError('')
    try {
      const next = [...attachments]
      for (const file of files) next.push(await parseAttachment(file))
      if (token !== batch.current) return
      if (new Blob([JSON.stringify(next)]).size > 1800000) throw new Error('附件总量过大，请分批发送')
      if (new Blob(next.map(item => item.text || '')).size > 84000) throw new Error('文字过长，请分批发送')
      setAttachments(next)
    } catch (error) {
      if (token === batch.current) setFileError(error instanceof Error ? error.message : '附件解析失败')
    } finally {
      if (token === batch.current) setParsing(false)
    }
  }
  useEffect(() => {
    batch.current++
    setAttachments([])
    setFileError('')
    setParsing(false)
  }, [doc?.id])
  const [scope, setScope] = useState<'slide' | 'deck'>('slide')
  const [input, setInput] = useState('')
  const thread = useRef<HTMLDivElement>(null)
  const followThread = useRef(true)
  const composer = useRef<HTMLTextAreaElement>(null)
  const draft = pending?.ask.mode === 'edit' ? liveProposal(pending.text) : pending?.text
  const [mode, setMode] = useState<AssistantMode>('edit')
  const [reference, setReference] = useState<ArticlePage>()
  const needsText = mode !== 'image' || !!attachments.length || !!reference
  const missingKey = needsText && !ai.keySource ? '文字' : mode === 'image' && !ai.imageKeySource ? '图片' : ''
  const canSend = !!doc && !busy && !parsing && !!input.trim()
  const revisions = doc?.messages.filter((item) => item.proposal) ?? []
  const pendingCount = revisions.filter((item) => item.status === 'pending').length
  const suggestions = mode === 'image'
    ? [{ title: '设计一张横版插图', prompt: '一张横版杂志插图，构图简洁，留出标题空间。主题是' },
       { title: '画一张水彩插画', prompt: '一张有纸张纹理的手绘水彩插画，色彩柔和。画面中有' }]
    : mode === 'chat'
    ? [{ title: '提炼核心观点', prompt: '请提炼作品中的核心观点，按重要程度整理。' },
       { title: '找出需要补充的论据', prompt: '哪些观点还缺少论据？请逐条指出，并解释原因。' }]
    : doc?.kind === 'slides'
    ? [{ title: '精简本页内容', prompt: '精简当前幻灯片的正文，保留最重要的信息。' },
       { title: '突出核心结论', prompt: '改写当前页，将核心结论放在开头，并列出支撑要点。' }]
    : [{ title: '润色文章开头', prompt: '润色当前文章的开头，让叙述更自然，保留原来的语气。' },
       { title: '梳理文章结构', prompt: '重新组织文章段落，补充必要的小标题，保留核心信息。' },
       { title: '设计公众号互动问答', prompt: '保留全文，在适合的段落后加入一组能引发读者思考的互动问答，供公众号排版使用。' }]
  const intro = mode === 'image' ? '描述画面，生成的图片会插入作品并保存到素材库。'
    : mode === 'chat' ? '围绕当前作品提问，问答会保留原文。' : '描述想要的修改，OmniX 会直接更新画布。'
  const link = input.match(/https?:\/\/[^\s，。！？、；）)】]+/i)?.[0] || ''
  useEffect(() => { setReference(undefined); setInput(''); setScope('slide'); setTab('chat') }, [doc?.id])
  useEffect(() => {
    if (tab !== 'chat' || !thread.current || !followThread.current) return
    thread.current.scrollTop = thread.current.scrollHeight
  }, [pending, doc?.messages.length, tab])
  useEffect(() => { followThread.current = true }, [doc?.id, tab])

  function send() {
    if (!doc || !canSend) return
    if (missingKey) return onSettings(missingKey === '图片')
    setInput('')
    followThread.current = true
    setTab('chat')
    const source = reference ? [reference.title, reference.url, reference.text].join('\n') : undefined
    setReference(undefined)
    setAttachments([])
    setFileError('')
    onSend({ prompt: input.trim(), reference: source, mode, attachments, scope: doc.kind === 'slides' && mode !== 'image' ? scope : undefined })
  }

  return <Surface id="workbench-assistant" className="assistant-panel" role="complementary" aria-label="创作助手">
    <div className="assistant-header">
      <div className="assistant-heading"><span className="assistant-icon small"><Sparkles size={16} /></span><strong>创作助手</strong></div>
      <Button variant="ghost" size="icon" onClick={onClose} title="收起助手" aria-label="收起助手"><PanelRightClose size={17} /></Button>
    </div>
    <SegmentedControl className="assistant-tabs" aria-label="助手视图" value={tab}
      items={[
        { value: 'chat', label: '创作' },
        { value: 'browser', label: '浏览器' },
        { value: 'revisions', label: pendingCount ? `修改记录（${pendingCount}）` : '修改记录' },
      ]}
      onValueChange={(value) => setTab(value as typeof tab)} />
    <div ref={thread} className="assistant-thread scrollbar" onScroll={(event) => {
      const panel = event.currentTarget
      followThread.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 64
    }}>
      {tab === 'browser' && <ArticleBrowser key={doc?.id} initial={link} onAttach={page => {
        setReference(page)
        setTab('chat')
        composer.current?.focus()
      }} />}
      {tab === 'chat' && hasEarlier && <Button variant="ghost" size="sm" disabled={loadingHistory} onClick={() => {
        followThread.current = false
        onEarlier()
      }}>更早的对话</Button>}
      {tab === 'browser' ? null : tab === 'revisions' ? revisions.length ? revisions.map((message) =>
        <Revision key={message.id} message={message} locked={reviewing} onResolve={onResolve} onReview={onReview} />
      ) : <div className="assistant-welcome"><span className="assistant-icon"><PenLine size={22} /></span><h2>还没有修改记录</h2><p>OmniX 的改写会保存在这里。</p></div>
      : !doc || !doc.messages.length && !pending
        ? <div className="assistant-welcome">
          <span className="assistant-icon"><Sparkles size={25} strokeWidth={1.65} /></span>
          <h2>{doc ? '一起打磨这份作品' : '选择一份作品'}</h2>
          <p>{doc ? intro : '打开或新建作品后开始创作。'}</p>
          {doc && <div className="suggested-prompts">{suggestions.map((item) =>
            <Button variant="outline" size="sm" key={item.title} type="button" onClick={() => { setInput(item.prompt); composer.current?.focus() }}>
              <span>{item.title}</span><ArrowDownRight size={15} />
            </Button>)}</div>}
        </div>
        : <>
          {doc.messages.map((message) => <div key={message.id} className={`chat-entry chat-${message.role}`}>
            {message.role === 'assistant' && <div className="chat-byline"><Sparkles size={14} /> {message.agent === 'omnix' ? 'OmniX' : message.agent || '创作助手'}
              {message.model && <span>{message.model}</span>}
              {message.effort && <span>推理 · {effortLabels[message.effort]}</span>}</div>}
            <div className={`chat-text ${message.status === 'error' ? 'chat-error' : ''}`}>{message.role === 'assistant' && message.status !== 'error' ? <MarkdownText text={message.text} /> : message.text}</div>
            {message.status === 'stopped' && <div className="chat-stop-note">本次生成已停止。</div>}
            {message.proposal && <Revision message={message} locked={reviewing} onResolve={onResolve} onReview={onReview} />}
          </div>)}
          {pending && <>
            <div className="chat-entry chat-user"><div className="chat-text">{pending.ask.prompt}</div></div>
            <div className="chat-entry chat-assistant">
              <div className="chat-byline" role="status"><span className="working-dot" />
                {stopping ? '正在停止…' : pending.ask.mode === 'edit' && draft ? '正在修改作品…' : pending.ask.mode === 'image' ? '正在生成图片…' : 'OmniX 正在生成…'}
              </div>
              {draft && (pending.ask.mode === 'edit'
                ? <p className="chat-stop-note">正在左侧画布更新预览</p>
                : <div className="chat-text"><MarkdownText text={draft} /></div>)}
            </div>
          </>}
        </>}
    </div>
    <div className="assistant-bottom">
      {doc && <div className="context-row">
        <span title={docTitle(doc)}>{doc.kind === 'article' ? <FileText size={13} /> : <Presentation size={13} />}
          {doc.kind === 'slides' ? `第 ${slide + 1} 页 · ` : ''}{docTitle(doc)}</span>
        {selection && mode !== 'image' && <button type="button" className="context-selection" onClick={onClearSelection} title={selection}>选中文本 <X size={11} /></button>}
      </div>}
      {reference && <div className="context-row"><button className="context-selection" type="button" onClick={() => setReference(undefined)} title="移除网页引用">{reference.title} ×</button></div>}
      {link && !reference && tab !== 'browser' && <Button type="button" size="sm" variant="ghost" onClick={() => setTab('browser')}>预览链接 · 发送时自动读取</Button>}
      {doc?.kind === 'slides' && mode !== 'image' && <label className="composer-scope">{mode === 'edit' ? '修改范围' : '引用范围'}
        <Select aria-label="演示修改范围" value={scope} onChange={(event) => setScope(event.currentTarget.value as typeof scope)}>
          <option value="slide">当前页</option><option value="deck">整份演示</option>
        </Select>
      </label>}
      <form className="composer" onDragOver={event => event.preventDefault()}
        onDrop={event => {
          if (event.dataTransfer.files.length) {
            event.preventDefault()
            void attach(Array.from(event.dataTransfer.files))
          }
        }} onSubmit={(event) => { event.preventDefault(); send() }}>
        <input hidden multiple type="file" ref={picker} accept={acceptedFiles} aria-label="上传附件"
          onChange={event => {
            void attach(Array.from(event.target.files ?? []))
            event.target.value = ''
          }} />
        {!!attachments.length && <div className="attachment-list">{attachments.map((item, index) =>
          <div key={index} className="attachment-chip">
            {item.image ? <img src={item.image} alt={item.name} /> : <FileText size={14} />}
            <span title={item.name}>{item.name}</span>
            {item.text && <small>{item.text.endsWith('（已截断）') ? '已截断' : item.text.length + ' 字'}</small>}
            <button type="button" aria-label={'移除 ' + item.name} disabled={parsing} onClick={() => {
              setAttachments(attachments.filter((_, i) => i !== index))
              setFileError('')
            }}><X size={13} /></button>
          </div>)}</div>}
        {parsing && <div role="status" className="model-loading">正在解析附件…</div>}
        {fileError && <div role="alert" className="model-loading">{fileError}</div>}
        <Textarea ref={composer} onPaste={event => {
          if (event.clipboardData.files.length) {
            event.preventDefault()
            void attach(Array.from(event.clipboardData.files))
          }
        }} value={input} placeholder={!doc ? '请先打开一份作品' : mode === 'chat' ? '提问或分析附件，保留作品原文…' : mode === 'image' ? '描述要插入的图片…' : '描述修改、生成图片或分析附件…'}
          aria-label="创作指令" disabled={!doc} maxLength={1500}
          onChange={(event) => setInput(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() }
          }} />
        <div className="composer-toolbar">
          <button type="button" className="attach-button" title="添加图片或文件" aria-label="添加图片或文件"
            disabled={!doc || parsing || attachments.length >= 5} onClick={() => picker.current?.click()}><Paperclip size={16} /></button>
          <ModelControls ai={ai} mode={mode} onMode={setMode} onSettings={onSettings} disabled={!!pending} />
          {pending
            ? <Button type="button" size="icon" className="send-button" disabled={stopping} title="停止生成" aria-label="停止生成" onClick={onStop}><Square size={14} fill="currentColor" /></Button>
            : <Button type="submit" size="icon" className="send-button" title="发送消息" aria-label="发送消息" disabled={!canSend}><ArrowUp size={17} /></Button>}
        </div>
      </form>
      {missingKey && <button type="button" className="assistant-footnote" onClick={() => onSettings(missingKey === '图片')}>设置{missingKey}模型 API Key →</button>}
    </div>
  </Surface>
}
