import { useEffect, useRef, useState } from 'react'
import { ArrowDownRight, ArrowUp, Braces, Check, ChevronDown, FileText, PanelRightClose, PenLine, Presentation, Sparkles, Square, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { docTitle, type Agent, type Doc, type Message } from '@/lib/studio'
import { liveProposal } from '@/lib/agent'
import { markdownHTML } from '@/lib/markdown'

export type Ask = { prompt: string; agent: string; mode: 'chat' | 'edit' | 'image'; scope?: 'slide' | 'deck' }
type Props = {
  doc: Doc | undefined
  agents: Agent[]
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
    <div className="revision-label"><PenLine size={14} /> 修改建议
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

export function Assistant({ doc, agents, selection, slide, pending, stopping, busy, reviewing, onSend, onStop, onResolve, hasEarlier, loadingHistory, onEarlier, onReview, onClose, onSettings, onClearSelection }: Props) {
  const [tab, setTab] = useState<'chat' | 'revisions'>('chat')
  const [mode, setMode] = useState<Ask['mode']>('chat')
  const [scope, setScope] = useState<'slide' | 'deck'>('slide')
  const [input, setInput] = useState('')
  const [selected, setSelected] = useState('')
  const thread = useRef<HTMLDivElement>(null)
  const followThread = useRef(true)
  const composer = useRef<HTMLTextAreaElement>(null)
  const draft = pending?.ask.mode === 'edit' ? liveProposal(pending.text) : pending?.text
  const codex = agents.find((item) => item.id === 'codex' && item.available)
  const agent = mode === 'image' ? codex : agents.find((item) => item.id === selected && item.available) ?? agents.find((item) => item.available)
  const revisions = doc?.messages.filter((item) => item.proposal) ?? []
  const pendingCount = revisions.filter((item) => item.status === 'pending').length
  const suggestions = doc?.kind === 'slides'
    ? [{ title: '精简本页内容', prompt: '精简当前幻灯片的正文，保留最重要的信息。', mode: 'edit' as const },
       { title: '梳理汇报结构', prompt: '根据当前页的主题，建议一套完整的汇报结构。', mode: 'chat' as const }]
    : [{ title: '润色文章开头', prompt: '润色当前文章的开头，让叙述更自然，保留原来的语气。', mode: 'edit' as const },
       { title: '梳理文章结构', prompt: '查看现在的文章，给我一些结构调整的建议。', mode: 'chat' as const },
       { title: '想几个备选标题', prompt: '为这篇文章拟五个语气不同的标题。', mode: 'chat' as const }]
  useEffect(() => { setInput(''); setMode('chat'); setScope('slide'); setTab('chat') }, [doc?.id])
  useEffect(() => {
    if (selection) setMode('edit')
  }, [selection])
  useEffect(() => {
    if (tab !== 'chat' || !thread.current || !followThread.current) return
    thread.current.scrollTop = thread.current.scrollHeight
  }, [pending, doc?.messages.length, tab])
  useEffect(() => { followThread.current = true }, [doc?.id, tab])

  function send() {
    if (!agent || !doc || busy || !input.trim()) return
    setInput('')
    followThread.current = true
    setTab('chat')
    onSend({ prompt: input.trim(), agent: agent.id, mode, scope: doc.kind === 'slides' && mode === 'edit' ? scope : undefined })
  }

  return <aside className="assistant-panel" aria-label="创作助手">
    <div className="assistant-header">
      <div className="assistant-heading"><span className="assistant-icon small"><Sparkles size={16} /></span><strong>创作助手</strong></div>
      <Button variant="ghost" size="icon" onClick={onClose} title="收起助手" aria-label="收起助手"><PanelRightClose size={17} /></Button>
    </div>
    <div className="assistant-tabs" aria-label="助手视图">
      <button className={tab === 'chat' ? 'active' : ''} type="button" onClick={() => setTab('chat')}>对话</button>
      <button className={tab === 'revisions' ? 'active' : ''} type="button" onClick={() => setTab('revisions')}>修改记录 {pendingCount > 0 && <span>{pendingCount}</span>}</button>
    </div>
    <div ref={thread} className="assistant-thread scrollbar" onScroll={(event) => {
      const panel = event.currentTarget
      followThread.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 64
    }}>
      {hasEarlier && <Button variant="ghost" size="sm" disabled={loadingHistory} onClick={() => {
        followThread.current = false
        onEarlier()
      }}>更早的对话</Button>}
      {tab === 'revisions' ? revisions.length ? revisions.map((message) =>
        <Revision key={message.id} message={message} locked={reviewing} onResolve={onResolve} onReview={onReview} />
      ) : <div className="assistant-welcome"><span className="assistant-icon"><PenLine size={22} /></span><h2>还没有修改记录</h2><p>选择「修改作品」让智能体生成可预览的改写。</p></div>
      : !doc || !doc.messages.length && !pending
        ? <div className="assistant-welcome">
          <span className="assistant-icon"><Sparkles size={25} strokeWidth={1.65} /></span>
          <h2>{doc ? '一起打磨这份作品' : '选择一份作品'}</h2>
          <p>{doc ? '聊聊你的想法，也可以请本地智能体修改全文或选中的段落。' : '打开或新建作品后，就可以开始对话。'}</p>
          {doc && <div className="suggested-prompts">{suggestions.map((item) =>
            <button key={item.title} type="button" onClick={() => { setInput(item.prompt); setMode(item.mode); composer.current?.focus() }}>
              <span>{item.title}</span><ArrowDownRight size={15} />
            </button>)}</div>}
        </div>
        : <>
          {doc.messages.map((message) => <div key={message.id} className={`chat-entry chat-${message.role}`}>
            {message.role === 'assistant' && <div className="chat-byline"><Sparkles size={14} /> {agents.find((item) => item.id === message.agent)?.name || '创作助手'}</div>}
            <div className={`chat-text ${message.status === 'error' ? 'chat-error' : ''}`}>{message.role === 'assistant' && message.status !== 'error' ? <MarkdownText text={message.text} /> : message.text}</div>
            {message.status === 'stopped' && <div className="chat-stop-note">本次生成已停止。</div>}
            {message.proposal && <Revision message={message} locked={reviewing} onResolve={onResolve} onReview={onReview} />}
          </div>)}
          {pending && <>
            <div className="chat-entry chat-user"><div className="chat-text">{pending.ask.prompt}</div></div>
            <div className="chat-entry chat-assistant">
              <div className="chat-byline" role="status"><span className="working-dot" />
                {stopping ? '正在停止…' : pending.ask.mode === 'edit' && draft ? '正在生成修改建议…' : '本地智能体正在生成…'}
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
      </div>}
      {doc?.kind === 'slides' && mode === 'edit' && <label className="composer-scope">修改范围
        <select aria-label="演示修改范围" value={scope} onChange={(event) => setScope(event.currentTarget.value as typeof scope)}>
          <option value="slide">当前页</option><option value="deck">整份演示</option>
        </select>
      </label>}
      <form className="composer" onSubmit={(event) => { event.preventDefault(); send() }}>
        <textarea ref={composer} value={input} placeholder={doc ? mode === 'image' ? '描述你想生成的图片…' : '输入想法，或描述你想做的修改…' : '请先打开一份作品'}
          aria-label="创作对话输入" disabled={!doc} maxLength={1500}
          onChange={(event) => setInput(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() }
          }} />
        <div className="composer-toolbar">
          <label className="composer-select"><Braces size={14} /><select aria-label="对话模式" value={mode} onChange={(event) => setMode(event.currentTarget.value as Ask['mode'])}>
            <option value="chat">对话</option><option value="edit">修改作品</option><option value="image" disabled={!codex}>生成图片</option>
          </select><ChevronDown size={12} /></label>
          <label className="composer-select agent-select"><span className={`agent-dot ${agent ? 'online' : ''}`} />
            <select aria-label="本地智能体" disabled={mode === 'image'} value={agent?.id || ''} onChange={(event) => setSelected(event.currentTarget.value)}>
              {!agent && <option value="">未检测到 CLI</option>}
              {agents.map((item) => <option key={item.id} value={item.id} disabled={!item.available}>{item.name}{item.available ? '' : ' · 未安装'}</option>)}
            </select><ChevronDown size={12} />
          </label>
          {pending
            ? <Button type="button" size="icon" className="send-button" disabled={stopping} title="停止生成" aria-label="停止生成" onClick={onStop}><Square size={14} fill="currentColor" /></Button>
            : <Button type="submit" size="icon" className="send-button" title="发送消息" aria-label="发送消息" disabled={!doc || busy || !agent || !input.trim()}><ArrowUp size={17} /></Button>}
        </div>
      </form>
      <button type="button" className="assistant-footnote" onClick={onSettings}><span className={`agent-dot ${agent ? 'online' : ''}`} />{agent ? '由本地 CLI 提供支持' : '配置本地智能体'}</button>
    </div>
  </aside>
}
