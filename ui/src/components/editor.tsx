import { Input, Select, Textarea } from '@/components/ui/liquid'
import { dialogAutoFocus } from '@/components/ui/input'
import { useEffect, useImperativeHandle, useRef, useState, type DragEvent, type Ref } from 'react'
import { EditorContent, InputRule, useEditor, type Editor } from '@tiptap/react'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import Image from '@tiptap/extension-image'
import { TableKit } from '@tiptap/extension-table'
import TaskItem from '@tiptap/extension-task-item'
import TaskList from '@tiptap/extension-task-list'
import Highlight from '@tiptap/extension-highlight'
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics'
import { FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { type Doc } from '@/lib/studio'
import { editorMarkdown } from '@/lib/editor-markdown'
import { markdownHTML } from '@/lib/markdown'
import { matchBlockMath, matchInlineMath, mathError, mathOptions, renderMath } from '@/lib/math'
import {
  addLocalMaterial, addRemoteMaterial, droppedImageURL, droppedMaterial, hasMaterial,
  insertMaterialMarkdown, materialAlt, textareaPositionAtPoint, type Material,
} from '@/lib/media'
import { MediaLibrary } from './media-library'
import { Dialog } from './dialog'
import { ArticleToolbar, type EditorPanel } from './editor-toolbar'
import { EditorUtility } from './editor-utilities'

export type ArticleMode = 'edit' | 'source' | 'preview'
export type ArticleEditorHandle = { insertImage: (item: Material) => boolean }
type Props = {
  ref?: Ref<ArticleEditorHandle>
  doc: Doc
  project: string
  mode: ArticleMode
  locked: boolean
  onChange: (patch: Partial<Doc>) => void
  onSelection: (text: string) => void
  onMode: (mode: ArticleMode) => void
}
type InsertKind = 'link' | 'image' | 'math' | 'question'
type Insert = {
  kind: InsertKind
  snapshot: ProseMirrorNode
  from: number
  to: number
  value: string
  block: boolean
  answer?: string
  existingMath?: boolean
  existingLink?: boolean
}

const coverExtension = Image.extend({
  addAttributes() {
    return { ...this.parent?.(), loading: { default: 'lazy' }, referrerpolicy: { default: 'no-referrer' } }
  },
}).configure({ inline: false, allowBase64: false })

function looksLikeMarkdown(text: string) {
  return /^(?:#{1,6} | {0,3}(?:```|~~~|> ?|[-*+] |\d+[.)] |\|.+\|))|\*\*[^*]+\*\*|~~[^~]+~~|==[^=]+==|`[^`]+`|\[[^\]]+\]\([^\n)]+\)|\$\$[\s\S]*\$\$|\$[^$\s\n][^$\n]*\$/m.test(text)
}

function imageNode(item: Material) {
  return { type: 'image', attrs: { src: item.url, alt: materialAlt(item) } }
}

function dropPosition(editor: Editor, x: number, y: number) {
  const { view, state } = editor
  const bounds = view.dom.getBoundingClientRect()
  if (y <= bounds.top) return 0
  if (y >= bounds.bottom) return state.doc.content.size
  const left = Math.max(bounds.left + 1, Math.min(x, bounds.right - 1))
  return view.posAtCoords({ left, top: y })?.pos ?? state.selection.to
}

export function ArticleEditor({ ref, doc, project, mode, locked, onChange, onSelection, onMode }: Props) {
  const [insert, setInsert] = useState<Insert | null>(null)
  const [error, setError] = useState('')
  const [panel, setPanel] = useState<EditorPanel | null>(null)
  const activeEditor = useRef<Editor | null>(null)
  const source = useRef<HTMLTextAreaElement>(null)
  const dropCaret = useRef<HTMLSpanElement>(null)
  const caret = useRef<'edit' | HTMLTextAreaElement | null>(null)
  const clickMath = useRef<(node: ProseMirrorNode, pos: number) => void>(() => {})
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        underline: false,
        link: { openOnClick: false, HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' } },
      }),
      Markdown, coverExtension, TableKit, TaskList, TaskItem.configure({ nested: true }), Highlight,
      InlineMath.extend({
        markdownTokenizer: { name: 'inlineMath', level: 'inline', start: (source) => source.indexOf('$'), tokenize: matchInlineMath },
        addInputRules() {
          return [new InputRule({
            find(text) {
              if (!text.endsWith('$')) return null
              for (const match of text.matchAll(/(^|[^$\\])(\$(?![$\s]))/g)) {
                const index = (match.index ?? 0) + (match[1]?.length ?? 0)
                const syntax = matchInlineMath(text.slice(index))
                if (syntax && index + syntax.raw.length === text.length) {
                  return { text: syntax.raw, index, data: { latex: syntax.latex } }
                }
              }
              return null
            },
            handler: ({ state, range, match }) => {
              state.tr.replaceWith(range.from, range.to, this.type.create({ latex: match.data?.latex }))
            },
          })]
        },
      }).configure({ katexOptions: mathOptions, onClick: (node, pos) => clickMath.current(node, pos) }),
      BlockMath.extend({
        markdownTokenizer: {
          name: 'blockMath', level: 'block', start: (source) => source.search(/(?:^|\n)\$\$(?!\$)/), tokenize: matchBlockMath,
        },
        addInputRules() {
          return [new InputRule({
            find(text) {
              const syntax = matchBlockMath(text)
              return syntax?.raw === text ? { text, index: 0, data: { latex: syntax.latex } } : null
            },
            handler: ({ state, range, match }) => {
              const start = state.doc.resolve(range.from)
              if (!start.depth || !start.parent.isTextblock || range.from !== start.start() || range.to !== start.end()) return null
              const parent = start.node(-1)
              if (!parent.canReplaceWith(start.index(-1), start.indexAfter(-1), this.type)) return null
              state.tr.replaceWith(start.before(), start.after(), this.type.create({ latex: match.data?.latex }))
            },
          })]
        },
      }).configure({ katexOptions: { ...mathOptions, displayMode: true }, onClick: (node, pos) => clickMath.current(node, pos) }),
    ],
    content: doc.body,
    contentType: 'markdown',
    immediatelyRender: false,
    editorProps: {
      attributes: { class: 'prose-content', 'aria-label': '文章正文', spellcheck: 'false' },
      handleKeyDown: (_, event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
          event.preventDefault()
          setPanel('find')
          return true
        }
        return false
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved || !event.dataTransfer || !activeEditor.current?.isEditable) return false
        const transfer = event.dataTransfer
        const files = Array.from(transfer.files).filter((file) => file.type.startsWith('image/'))
        const external = !files.length ? droppedImageURL(transfer) : ''
        if (!files.length && !external) return false
        event.preventDefault()
        event.stopPropagation()
        const position = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.to
        void insertDroppedImages(position, files, external)
        return true
      },
      handlePaste: (_, event) => {
        const pictures = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'))
        if (pictures.length && activeEditor.current?.isEditable) {
          event.preventDefault()
          void insertDroppedImages(activeEditor.current.state.selection.to, pictures)
          return true
        }
        const text = event.clipboardData?.getData('text/plain') || ''
        const current = activeEditor.current
        if (!current?.isEditable || event.clipboardData?.getData('text/html') || !looksLikeMarkdown(text)) return false
        return current.commands.insertContent(text, { contentType: 'markdown' })
      },
    },
    onFocus: () => { caret.current = 'edit' },
    onUpdate: ({ editor }) => onChange({ body: editorMarkdown(editor) }),
    onSelectionUpdate: ({ editor }) => {
      const { from, to, empty } = editor.state.selection
      if (empty) return onSelection('')
      const text = editor.state.doc.textBetween(from, to, '\n')
      const markdown = editorMarkdown(editor, { type: 'doc', content: editor.state.doc.slice(from, to).content.toJSON() ?? [] })
      onSelection(markdown && editorMarkdown(editor).includes(markdown) ? markdown : text)
    },
  })
  activeEditor.current = editor
  useEffect(() => {
    if (editor && editorMarkdown(editor) !== doc.body) {
      editor.commands.setContent(doc.body, { contentType: 'markdown', emitUpdate: false })
    }
  }, [doc.body, editor])
  useEffect(() => { editor?.setEditable(!locked && mode === 'edit', false) }, [editor, locked, mode])
  const disabled = locked || mode !== 'edit' || !editor

  // A drop uses the pointer. Sidebar actions preserve selected text and use
  // its trailing edge, or append if the author has never placed a caret.
  function insertImage(item: Material, position?: number) {
    if (locked || mode === 'preview' || insert) return false
    setError('')
    if (mode === 'source') {
      const field = source.current
      if (!field) return false
      const pos = position ?? (caret.current === field ? field.selectionEnd : field.value.length)
      insertMaterialMarkdown(field, item, pos, body => onChange({ body }))
      return true
    }
    if (!editor?.isEditable || editor.isDestroyed) return false
    const pos = position ?? (caret.current === 'edit' ? editor.state.selection.to : editor.state.doc.content.size)
    return editor.chain().focus().insertContentAt(pos, imageNode(item)).scrollIntoView().run()
  }
  useImperativeHandle(ref, () => ({ insertImage }))

  function clearDrop() {
    if (dropCaret.current) dropCaret.current.hidden = true
    source.current?.classList.remove('material-over')
  }

  useEffect(() => {
    window.addEventListener('dragend', clearDrop)
    return () => window.removeEventListener('dragend', clearDrop)
  }, [])

  // Capture before ProseMirror or the browser can insert the drag's URI.
  // Include the page margins and space below short articles.
  function materialEvent(event: DragEvent<HTMLDivElement>) {
    if (!hasMaterial(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    const field = source.current
    if (locked || mode === 'preview' || insert || (!field && !editor?.isEditable)) {
      event.dataTransfer.dropEffect = 'none'
      clearDrop()
      return
    }
    event.dataTransfer.dropEffect = 'copy'
    const { clientX: x, clientY: y } = event
    if (event.type === 'drop') {
      clearDrop()
      const item = droppedMaterial(event.dataTransfer)
      if (!item) return
      const position = field ? textareaPositionAtPoint(field, x, y) : dropPosition(editor!, x, y)
      if (!insertImage(item, position)) setError('请在正文中重新选择图片位置')
      return
    }
    if (field) {
      field.classList.add('material-over')
    } else if (editor && dropCaret.current) {
      const marker = dropCaret.current
      const line = editor.view.coordsAtPos(dropPosition(editor, x, y))
      const box = marker.parentElement!.getBoundingClientRect()
      marker.hidden = false
      marker.style.left = line.left - box.left + 'px'
      marker.style.top = line.top - box.top + 'px'
      marker.style.width = Math.max(3, line.right - line.left) + 'px'
      marker.style.height = Math.max(3, line.bottom - line.top) + 'px'
    }
  }

  clickMath.current = (node, pos) => {
    if (!editor || disabled) return
    setError('')
    setInsert({
      kind: 'math', snapshot: editor.state.doc, from: pos, to: pos + node.nodeSize,
      value: String(node.attrs.latex || ''), block: node.type.name === 'blockMath', existingMath: true,
    })
  }

  function beginInsert(kind: InsertKind) {
    if (!editor || disabled) return
    const { from, to } = editor.state.selection
    const node = editor.state.doc.nodeAt(from)
    if (kind === 'math' && node && to - from === node.nodeSize &&
        (node.type.name === 'inlineMath' || node.type.name === 'blockMath')) {
      clickMath.current(node, from)
      return
    }
    const selected = editor.state.doc.textBetween(from, to, '\n')
    const link = editor.getAttributes('link').href as string | undefined
    setError('')
    setInsert({
      kind, snapshot: editor.state.doc, from, to,
      answer: kind === 'question' ? selected.replace(/\s+/g, ' ') : '',
      value: kind === 'link' ? link || '' : kind === 'math' ? selected : '',
      block: kind === 'math' && (!selected || selected.includes('\n')), existingLink: kind === 'link' && !!link,
    })
  }

  function clearInsert() {
    setInsert(null)
    setError('')
  }

  async function insertDroppedImages(position: number, files: File[], external = '') {
    const captured = activeEditor.current
    try {
      const assets = external ? [await addRemoteMaterial(project, external)]
        : await Promise.all(files.map((file) => addLocalMaterial(project, file)))
      if (!captured || captured.isDestroyed || !captured.isEditable) return
      captured.chain().focus().insertContentAt(Math.min(position, captured.state.doc.content.size),
        assets.map(imageNode)).run()
    } catch (error) { setError(error instanceof Error ? error.message : '无法导入图片') }
  }

  function insertLibraryImage(asset: { url: string; name: string }) {
    if (!editor || !insert || editor.state.doc !== insert.snapshot) {
      setError('正文已发生变化，请关闭后重新选择插入位置。')
      return
    }
    if (!editor.chain().focus().insertContentAt({ from: insert.from, to: insert.to }, imageNode(asset)).run()) {
      setError('当前光标位置不适合插入图片。')
      return
    }
    clearInsert()
  }

  function applyInsert(remove = false) {
    if (!insert || !editor || disabled) return
    if (editor.state.doc !== insert.snapshot) return setError('正文已发生变化，请关闭后重新选择插入位置。')
    const value = insert.value.trim()
    const { from, to, kind } = insert
    let applied = false
    if (kind === 'question') {
      const answer = insert.answer?.trim().replace(/\s+/g, ' ')
      if (!value || !answer) return setError('请填写问题和答案。')
      applied = editor.chain().focus().insertContentAt({ from, to }, {
        type: 'blockquote', content: ['问：' + value, '答：' + answer].map(text =>
          ({ type: 'paragraph', content: [{ type: 'text', text }] })),
      }).run()
    } else if (kind === 'math') {
      if (!remove && !value) return setError('请输入 LaTeX 公式。')
      if (!remove && /\r?\n/.test(value) && !insert.block) return setError('多行公式请使用独立公式。')
      if (!remove) {
        const invalid = mathError(value, insert.block)
        if (invalid) return setError(invalid)
      }
      const chain = editor.chain().focus()
      if (remove) applied = chain.deleteRange({ from, to }).run()
      else if (insert.existingMath) {
        applied = insert.block ? chain.updateBlockMath({ latex: value, pos: from }).run()
          : chain.updateInlineMath({ latex: value, pos: from }).run()
      } else {
        applied = chain.insertContentAt({ from, to }, { type: insert.block ? 'blockMath' : 'inlineMath', attrs: { latex: value } }).run()
      }
    } else {
      if (!remove && !/^https?:\/\/[^\s]+$/i.test(value)) return setError('请输入有效的 http 或 https 地址。')
      const chain = editor.chain().focus().setTextSelection({ from, to })
      if (kind === 'image') applied = chain.setImage({ src: value, alt: '文章插图' }).run()
      else if (remove) applied = chain.extendMarkRange('link').unsetLink().run()
      else if (from === to && !insert.existingLink) {
        applied = chain.insertContent({ type: 'text', text: value, marks: [{ type: 'link', attrs: { href: value } }] }).run()
      } else applied = chain.extendMarkRange('link').setLink({ href: value }).run()
    }
    if (!applied) return setError('当前光标位置不适合此操作。')
    clearInsert()
  }

  const mathPreview = insert?.kind === 'math' && insert.value.trim()
    ? renderMath(insert.value, insert.block) : ''

  return <>
    <ArticleToolbar editor={editor} disabled={disabled} mode={mode} panel={panel} hasCover={!!doc.cover}
      onMode={onMode} onPanel={(next) => setPanel(panel === next ? null : next)} onInsert={beginInsert}
      onCover={() => onChange({ cover: doc.cover ? '' : '/editorial-cover.jpg' })} />
    {!disabled && panel && editor && <EditorUtility editor={editor} panel={panel} onClose={() => setPanel(null)} />}
    {insert?.kind === 'question' && <Dialog title="插入互动问答" onClose={clearInsert}>
      <form className="modal-content formula-form" onSubmit={event => { event.preventDefault(); applyInsert() }}>
        <label htmlFor="question-input">问题</label>
        <Input id="question-input" ref={dialogAutoFocus} value={insert.value} required maxLength={180}
          placeholder="想让读者先想一想什么？" onChange={event => setInsert({ ...insert, value: event.target.value })} />
        <label htmlFor="answer-input">答案</label>
        <Textarea id="answer-input" rows={3} value={insert.answer} required maxLength={1000}
          placeholder="写下答案或补充说明" onChange={event => setInsert({ ...insert, answer: event.target.value })} />
        <p className="modal-note">在正文中直接编辑问答。导出公众号时，读者可以点按或横滑查看答案。</p>
        {error && <p className="editor-form-error" role="alert">{error}</p>}
        <Button type="submit">插入问答</Button>
      </form>
    </Dialog>}
    {insert?.kind === 'math' && <Dialog title={insert.existingMath ? '编辑数学公式' : '插入数学公式'} onClose={clearInsert}>
      <form className="modal-content formula-form" onSubmit={(event) => { event.preventDefault(); applyInsert() }}>
        <label className="formula-type">公式类型
          <Select aria-label="公式类型" value={insert.block ? 'block' : 'inline'} disabled={insert.existingMath}
            onChange={(event) => { setError(''); setInsert({ ...insert, block: event.currentTarget.value === 'block' }) }}>
            <option value="inline">行内公式</option><option value="block">独立公式</option>
          </Select>
        </label>
        <label htmlFor="formula-input">LaTeX 公式</label>
        <Textarea id="formula-input" ref={dialogAutoFocus} spellCheck={false} maxLength={4000}
          value={insert.value} placeholder={String.raw`\frac{a}{b}`}
          onChange={(event) => { setError(''); setInsert({ ...insert, value: event.currentTarget.value }) }} />
        <div className="formula-preview scrollbar" aria-label="公式预览">
          {mathPreview ? <div dangerouslySetInnerHTML={{ __html: mathPreview }} /> : <span>输入 LaTeX 后查看预览</span>}
        </div>
        {error && <p className="editor-form-error" role="alert">{error}</p>}
        <footer className="formula-actions">
          {insert.existingMath && <Button type="button" variant="ghost" size="sm" onClick={() => applyInsert(true)}>删除公式</Button>}
          <span />
          <Button type="button" variant="outline" size="sm" onClick={clearInsert}>取消</Button>
          <Button type="submit" size="sm" disabled={!insert.value.trim()}>{insert.existingMath ? '更新公式' : '插入公式'}</Button>
        </footer>
      </form>
    </Dialog>}
    {insert?.kind === 'image' && <Dialog title="插入图片" notice={error} onClose={clearInsert}>
      <MediaLibrary project={project} onChoose={insertLibraryImage} />
    </Dialog>}
    {!insert && error && <p className="editor-form-error" role="alert">{error}</p>}
    {insert?.kind === 'link' && <form className="insert-url" onSubmit={(event) => { event.preventDefault(); applyInsert() }}
      onKeyDown={(event) => { if (event.key === 'Escape') clearInsert() }}>
      <label htmlFor="insert-url">链接地址</label>
      <Input id="insert-url" name="url" autoFocus placeholder="https://…" value={insert.value}
        onChange={(event) => { setError(''); setInsert({ ...insert, value: event.currentTarget.value }) }} />
      <Button type="submit" size="sm">{insert.existingLink ? '更新' : '插入'}</Button>
      {insert.existingLink && <Button type="button" size="sm" variant="ghost" onClick={() => applyInsert(true)}>移除链接</Button>}
      <Button type="button" size="sm" variant="ghost" onClick={clearInsert}>取消</Button>
      {error && <span role="alert">{error}</span>}
    </form>}
    <div className="article-scroll scrollbar" key={mode === 'source' ? 'source' : 'canvas'}
      onDragOverCapture={materialEvent} onDropCapture={materialEvent}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) clearDrop()
      }}>
      <article className={`writing-page theme-${doc.theme} ${mode === 'preview' ? 'is-preview' : ''}`}>
        <div className="page-meta"><FileText size={13} /> MARKDOWN 文章</div>
        {mode === 'preview'
          ? <h1 className="article-title">{doc.title || '未命名文章'}</h1>
          : <input className="article-title" aria-label="文章标题" value={doc.title} readOnly={locked} maxLength={160} placeholder="文章标题"
              onChange={(event) => onChange({ title: event.currentTarget.value })} />}
        {doc.cover && mode !== 'source' && <img className="article-cover" alt="午后阳光下的咖啡杯和摊开的笔记本" src={doc.cover} />}
        {mode === 'source'
          ? <textarea ref={source} aria-label="Markdown 源码" className="source-editor" value={doc.body} readOnly={locked} spellCheck={false} placeholder="写下第一段 Markdown…"
              onFocus={(event) => { caret.current = event.currentTarget }}
              onChange={(event) => onChange({ body: event.currentTarget.value })}
              onSelect={(event) => onSelection(event.currentTarget.value.slice(event.currentTarget.selectionStart, event.currentTarget.selectionEnd))} />
          : mode === 'preview'
            ? <div className="prose-content" aria-label="Markdown 预览" dangerouslySetInnerHTML={{ __html: markdownHTML(doc.body) }} />
            : <div className={`editor-wrap ${doc.body ? '' : 'editor-empty'}`}>
                <EditorContent editor={editor} />
                <span ref={dropCaret} hidden aria-hidden className="material-caret" />
              </div>}
      </article>
    </div>
  </>
}
