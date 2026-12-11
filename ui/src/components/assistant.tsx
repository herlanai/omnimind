import { useEffect, useRef, useState } from 'react'
import { ArrowDownRight, ArrowUp, Check, ImagePlus, FileText, PanelRightClose, PenLine, Presentation, Sparkles, Square, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { effortLabels, ModelControls, useModelChoice, type ModelChoice } from './model-controls'
import { ArticleBrowser, type ArticlePage } from './article-browser'
import { docTitle, type Agent, type Doc, type Message } from '@/lib/studio'
import { liveProposal } from '@/lib/agent'
import { markdownHTML } from '@/lib/markdown'

export type Ask = ModelChoice & { prompt: string; reference?: string; agent: string; mode: 'edit' | 'image'; scope?: 'slide' | 'deck' }
type Props = {
  doc: Doc | undefined
  agents: Agent[]
  defaultAgent?: Agent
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
  onSettings: () => void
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

export function Assistant({ doc, agents, defaultAgent, selection, slide, pending, stopping, busy, reviewing, onSend, onStop, onResolve, hasEarlier, loadingHistory, onEarlier, onReview, onClose, onSettings, onClearSelection }: Props) {
  const [tab, setTab] = useState<'chat' | 'revisions' | 'browser'>('chat')
  const [mode, setMode] = useState<Ask['mode']>('edit')
  const [scope, setScope] = useState<'slide' | 'deck'>('slide')
  const [input, setInput] = useState('')
  const thread = useRef<HTMLDivElement>(null)
  const followThread = useRef(true)
  const composer = useRef<HTMLTextAreaElement>(null)
  const draft = pending?.ask.mode === 'edit' ? liveProposal(pending.text) : pending?.text
  const codex = agents.find((item) => item.id === 'codex' && item.available)
  const agent = mode === 'image' ? codex : defaultAgent
  const settings = useModelChoice(agent?.id || '')
  const canSend = !!doc && !!agent && !busy && !!input.trim() && settings.valid && !settings.loading
  const revisions = doc?.messages.filter((item) => item.proposal) ?? []
  const pendingCount = revisions.filter((item) => item.status === 'pending').length
  const suggestions = doc?.kind === 'slides'
    ? [{ title: '精简本页内容', prompt: '精简当前幻灯片的正文，保留最重要的信息。' },
       { title: '突出核心结论', prompt: '改写当前页，将核心结论放在开头，并列出支撑要点。' }]
    : [{ title: '润色文章开头', prompt: '润色当前文章的开头，让叙述更自然，保留原来的语气。' },
       { title: '梳理文章结构', prompt: '重新组织文章段落，补充必要的小标题，保留核心信息。' },
       { title: '精简全文', prompt: '精简正文，删除重复表达，保留关键事实和观点。' }]
  const [reference, setReference] = useState<ArticlePage>()
  const link = input.match(/https?:\/\/[^\s，。！？、；）)】]+/i)?.[0] || ''
  useEffect(() => { setReference(undefined); setInput(''); setMode('edit'); setScope('slide'); setTab('chat') }, [doc?.id])
  useEffect(() => {
    if (tab !== 'chat' || !thread.current || !followThread.current) return
    thread.current.scrollTop = thread.current.scrollHeight
  }, [pending, doc?.messages.length, tab])
  useEffect(() => { followThread.current = true }, [doc?.id, tab])

  function send() {
    if (!agent || !doc || !canSend) return
    setInput('')
    followThread.current = true
    setTab('chat')
    const source = mode !== 'image' && reference ? [reference.title, reference.url, reference.text].join('\n') : undefined
    setReference(undefined)
    onSend({ ...settings.choice, prompt: input.trim(), reference: source, agent: agent.id, mode, scope: doc.kind === 'slides' && mode === 'edit' ? scope : undefined })
  }

  return <aside className="assistant-panel" aria-label="创作助手">
    <div className="assistant-header">
      <div className="assistant-heading"><span className="assistant-icon small"><Sparkles size={16} /></span><strong>创作助手</strong></div>
      <Button variant="ghost" size="icon" onClick={onClose} title="收起助手" aria-label="收起助手"><PanelRightClose size={17} /></Button>
    </div>
    <div className="assistant-tabs" aria-label="助手视图">
      <button className={tab === 'chat' ? 'active' : ''} type="button" onClick={() => setTab('chat')}>创作</button>
      <button type="button" className={tab === 'browser' ? 'active' : ''} onClick={() => setTab('browser')}>浏览器</button>
      <button className={tab === 'revisions' ? 'active' : ''} type="button" onClick={() => setTab('revisions')}>修改记录 {pendingCount > 0 && <span>{pendingCount}</span>}</button>
    </div>
    <div ref={thread} className="assistant-thread scrollbar" onScroll={(event) => {
      const panel = event.currentTarget
      followThread.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 64
    }}>
      {tab === 'browser' && <ArticleBrowser key={doc?.id} initial={link} onAttach={page => {
        setReference(page)
        if (mode === 'image') setMode('edit')
        setTab('chat')
        composer.current?.focus()
      }} />}
      {tab === 'chat' && hasEarlier && <Button variant="ghost" size="sm" disabled={loadingHistory} onClick={() => {
        followThread.current = false
        onEarlier()
      }}>更早的对话</Button>}
      {tab === 'browser' ? null : tab === 'revisions' ? revisions.length ? revisions.map((message) =>
        <Revision key={message.id} message={message} locked={reviewing} onResolve={onResolve} onReview={onReview} />
      ) : <div className="assistant-welcome"><span className="assistant-icon"><PenLine size={22} /></span><h2>还没有修改记录</h2><p>Agent 的改写会保存在这里。</p></div>
      : !doc || !doc.messages.length && !pending
        ? <div className="assistant-welcome">
          <span className="assistant-icon"><Sparkles size={25} strokeWidth={1.65} /></span>
          <h2>{doc ? '一起打磨这份作品' : '选择一份作品'}</h2>
          <p>{doc ? '描述想要的修改，Agent 会直接更新画布。' : '打开或新建作品后开始创作。'}</p>
          {doc && <div className="suggested-prompts">{suggestions.map((item) =>
            <button key={item.title} type="button" onClick={() => { setInput(item.prompt); setMode('edit'); composer.current?.focus() }}>
              <span>{item.title}</span><ArrowDownRight size={15} />
            </button>)}</div>}
        </div>
        : <>
          {doc.messages.map((message) => <div key={message.id} className={`chat-entry chat-${message.role}`}>
            {message.role === 'assistant' && <div className="chat-byline"><Sparkles size={14} /> {agents.find((item) => item.id === message.agent)?.name || '创作助手'}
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
                {stopping ? '正在停止…' : pending.ask.mode === 'edit' && draft ? '正在修改作品…' : '本地智能体正在生成…'}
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
        {selection && <button type="button" className="context-selection" onClick={onClearSelection} title={selection}>选中文本 <X size={11} /></button>}
        <button className="image-tool" type="button" disabled={!codex} aria-pressed={mode === 'image'}
          aria-label="生成图片" title={codex ? '使用 Codex 生成并插入图片' : '需要 Codex CLI'}
          onClick={() => setMode(mode === 'image' ? 'edit' : 'image')}>
          <ImagePlus size={15} />{mode === 'image' && '生成图片'}
        </button>
      </div>}
      {reference && mode !== 'image' && <div className="context-row"><button className="context-selection" type="button" onClick={() => setReference(undefined)} title="移除网页引用">{reference.title} ×</button></div>}
      {link && !reference && tab !== 'browser' && mode !== 'image' && <Button type="button" size="sm" variant="ghost" onClick={() => setTab('browser')}>预览链接 · 发送时自动读取</Button>}
      {doc?.kind === 'slides' && mode === 'edit' && <label className="composer-scope">修改范围
        <select aria-label="演示修改范围" value={scope} onChange={(event) => setScope(event.currentTarget.value as typeof scope)}>
          <option value="slide">当前页</option><option value="deck">整份演示</option>
        </select>
      </label>}
      <form className="composer" onSubmit={(event) => { event.preventDefault(); send() }}>
        <textarea ref={composer} value={input} placeholder={doc ? mode === 'image' ? '描述你想生成的图片…' : '描述修改要求，或粘贴文章链接…' : '请先打开一份作品'}
          aria-label="创作指令" disabled={!doc} maxLength={1500}
          onChange={(event) => setInput(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() }
          }} />
        <div className="composer-toolbar">
          {agent && <ModelControls key={agent.id} settings={settings} />}
          {pending
            ? <Button type="button" size="icon" className="send-button" disabled={stopping} title="停止生成" aria-label="停止生成" onClick={onStop}><Square size={14} fill="currentColor" /></Button>
            : <Button type="submit" size="icon" className="send-button" title="发送消息" aria-label="发送消息" disabled={!canSend}><ArrowUp size={17} /></Button>}
        </div>
      </form>
      {!agent && <button type="button" className="assistant-footnote" onClick={onSettings}>配置默认智能体</button>}
    </div>
  </aside>
}
