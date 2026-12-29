import { Select } from '@/components/ui/liquid'
import { useEffect, useRef } from 'react'
import { type Editor, useEditorState } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import {
  Bold, ChevronDown, Code2, CodeXml, Ellipsis, Highlighter, ImagePlus, Italic, Link2,
  List, ListOrdered, ListTodo, ListTree, MessageCircleQuestion, Minus, Plus, Quote, Redo2, Search, Sigma,
  Strikethrough, Table2, Undo2, type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ArticleMode } from './editor'

export type EditorPanel = 'find' | 'outline'

function Tool({ icon: Icon, label, run, active, disabled }: {
  icon: LucideIcon; label: string; run: () => void; active?: boolean; disabled?: boolean
}) {
  return <Button variant="ghost" size="icon" title={label} aria-label={label} aria-pressed={active}
    disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={run}>
    <Icon size={16} strokeWidth={1.75} />
  </Button>
}

type ToolbarProps = {
  editor: Editor | null
  disabled: boolean
  mode: ArticleMode
  panel: EditorPanel | null
  hasCover: boolean
  onMode: (mode: ArticleMode) => void
  onPanel: (panel: EditorPanel) => void
  onInsert: (type: 'link' | 'image' | 'math' | 'question') => void
  onCover: () => void
}

function syncTextSelection(editor: Editor | null) {
  if (!editor?.isEditable) return
  const { view } = editor
  if (!view.hasFocus() || !(view.state.selection instanceof TextSelection)) return
  const selection = view.dom.ownerDocument.getSelection()
  const anchor = selection?.anchorNode
  const focus = selection?.focusNode
  if (!selection || !anchor || !focus || !view.dom.contains(anchor) || !view.dom.contains(focus)) return
  const doc = view.state.doc
  const next = TextSelection.between(
    doc.resolve(view.posAtDOM(anchor, selection.anchorOffset)),
    doc.resolve(view.posAtDOM(focus, selection.focusOffset)),
  )
  if (!next.eq(view.state.selection)) view.dispatch(view.state.tr.setSelection(next))
}

export function ArticleToolbar({ editor, disabled, mode, panel, hasCover, onMode, onPanel, onInsert, onCover }: ToolbarProps) {
  const toolbar = useRef<HTMLDivElement>(null)
  const status = useEditorState({
    editor,
    selector: ({ editor }) => ({
      canUndo: editor?.can().undo(),
      canRedo: editor?.can().redo(),
      heading: editor?.getAttributes('heading').level as number | undefined,
      bold: editor?.isActive('bold'),
      italic: editor?.isActive('italic'),
      strike: editor?.isActive('strike'),
      highlight: editor?.isActive('highlight'),
      code: editor?.isActive('code'),
      link: editor?.isActive('link'),
      table: editor?.isActive('table'),
      codeBlock: editor?.isActive('codeBlock'),
      language: editor?.getAttributes('codeBlock').language as string | undefined,
    }),
  })
  useEffect(() => {
    function dismiss(event: PointerEvent | KeyboardEvent) {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return
      toolbar.current?.querySelectorAll<HTMLDetailsElement>('details[open]').forEach((menu) => {
        if (event instanceof KeyboardEvent || !menu.contains(event.target as Node)) menu.open = false
      })
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', dismiss)
    }
  }, [])

  const insert = [
    { label: '无序列表', icon: List, run: () => editor?.chain().focus().toggleBulletList().run() },
    { label: '有序列表', icon: ListOrdered, run: () => editor?.chain().focus().toggleOrderedList().run() },
    { label: '任务清单', icon: ListTodo, run: () => editor?.chain().focus().toggleTaskList().run() },
    { label: '互动问答', icon: MessageCircleQuestion, run: () => onInsert('question') },
    { label: '引用', icon: Quote, run: () => editor?.chain().focus().toggleBlockquote().run() },
    { label: '代码块', icon: Code2, run: () => editor?.chain().focus().toggleCodeBlock().run() },
    { label: '表格', icon: Table2, run: () => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    { label: '分隔线', icon: Minus, run: () => editor?.chain().focus().setHorizontalRule().run() },
    { label: '插入图片', icon: ImagePlus, run: () => onInsert('image') },
  ]
  const languages = ['plaintext', 'javascript', 'typescript', 'python', 'go', 'rust', 'java', 'json', 'html', 'css', 'sql', 'bash', 'markdown', 'yaml']
  const language = status?.language || 'plaintext'

  return <div ref={toolbar} className="article-tools" onPointerDownCapture={() => syncTextSelection(editor)}>
    <div className="edit-toolbar" role="toolbar" aria-label="Markdown 编辑工具">
      <div className="toolbar-group">
        <Tool icon={Undo2} label="撤销" disabled={disabled || !status?.canUndo} run={() => { editor?.chain().focus().undo().run() }} />
        <Tool icon={Redo2} label="重做" disabled={disabled || !status?.canRedo} run={() => { editor?.chain().focus().redo().run() }} />
      </div>
      <div className="toolbar-group">
        <Select aria-label="段落样式" className="toolbar-select" disabled={disabled} value={status?.heading || 0}
          onChange={(event) => {
            syncTextSelection(editor)
            const level = Number(event.currentTarget.value) as 0 | 1 | 2 | 3 | 4 | 5 | 6
            if (level) editor?.chain().focus().setHeading({ level }).run()
            else editor?.chain().focus().setParagraph().run()
          }}>
          <option value={0}>正文</option>
          {[1, 2, 3, 4, 5, 6].map((level) => <option key={level} value={level}>H{level} · {level} 级标题</option>)}
        </Select>
      </div>
      <div className="toolbar-group">
        <Tool icon={Bold} label="粗体" active={status?.bold} disabled={disabled} run={() => { editor?.chain().focus().toggleBold().run() }} />
        <Tool icon={Italic} label="斜体" active={status?.italic} disabled={disabled} run={() => { editor?.chain().focus().toggleItalic().run() }} />
        <Tool icon={Strikethrough} label="删除线" active={status?.strike} disabled={disabled} run={() => { editor?.chain().focus().toggleStrike().run() }} />
        <Tool icon={Highlighter} label="高亮" active={status?.highlight} disabled={disabled} run={() => { editor?.chain().focus().toggleHighlight().run() }} />
        <Tool icon={CodeXml} label="行内代码" active={status?.code} disabled={disabled} run={() => { editor?.chain().focus().toggleCode().run() }} />
        <Tool icon={Link2} label={status?.link ? "编辑链接" : "添加链接"} active={status?.link} disabled={disabled} run={() => onInsert('link')} />
      </div>
      <div className="toolbar-group">
        {disabled ? <Button variant="ghost" size="sm" disabled><Plus size={15} />插入<ChevronDown size={12} /></Button> :
          <details className="editor-dropdown">
            <summary><Plus size={15} />插入<ChevronDown size={12} /></summary>
            <div className="popover editor-dropdown-menu">
              {insert.map(({ label, icon: Icon, run }) => <button type="button" key={label}
                onMouseDown={(event) => event.preventDefault()} onClick={(event) => {
                  event.currentTarget.closest('details')!.open = false
                  run()
                }}><Icon size={15} />{label}</button>)}
            </div>
          </details>}
        <Tool icon={Sigma} label="插入数学公式" disabled={disabled} run={() => onInsert('math')} />
      </div>
      <div className="toolbar-group article-toolbar-end">
        <Tool icon={Search} label="查找替换" active={panel === 'find'} disabled={disabled} run={() => onPanel('find')} />
        <Tool icon={ListTree} label="文章目录" active={panel === 'outline'} disabled={disabled} run={() => onPanel('outline')} />
        <Tool icon={Code2} label="切换 Markdown 源码" active={mode === 'source'} run={() => onMode(mode === 'source' ? 'edit' : 'source')} />
        <details className="editor-dropdown editor-dropdown-end">
          <summary aria-label="文章选项" title="文章选项"><Ellipsis size={17} /></summary>
          <div className="popover editor-dropdown-menu">
            <button type="button" disabled={disabled} onClick={(event) => {
              event.currentTarget.closest('details')!.open = false
              onCover()
            }}>{hasCover ? '移除示例封面' : '添加示例封面'}</button>
          </div>
        </details>
      </div>
    </div>
    {!disabled && status?.table && <div className="editor-contextbar" aria-label="表格工具">
      <span>表格</span>
      {([
        ['增加一行', () => editor?.chain().focus().addRowAfter().run(), editor?.can().addRowAfter()],
        ['增加一列', () => editor?.chain().focus().addColumnAfter().run(), editor?.can().addColumnAfter()],
        ['删除当前行', () => editor?.chain().focus().deleteRow().run(), editor?.can().deleteRow()],
        ['删除当前列', () => editor?.chain().focus().deleteColumn().run(), editor?.can().deleteColumn()],
        ['删除表格', () => editor?.chain().focus().deleteTable().run(), editor?.can().deleteTable()],
      ] as const).map(([label, run, enabled]) => <Button key={label} variant="ghost" size="sm" disabled={!enabled}
        onMouseDown={(event) => event.preventDefault()} onClick={() => { run() }}>{label}</Button>)}
    </div>}
    {!disabled && status?.codeBlock && <div className="editor-contextbar">
      <label>代码语言 <Select className="toolbar-select" aria-label="代码语言" value={language}
        onChange={(event) => editor?.chain().focus().updateAttributes('codeBlock', { language: event.currentTarget.value }).run()}>
        {(languages.includes(language) ? languages : [...languages, language]).map((id) => <option key={id} value={id}>{id}</option>)}
      </Select></label>
      <Button variant="ghost" size="sm" onClick={() => editor?.chain().focus().setParagraph().run()}>转为正文</Button>
    </div>}
  </div>
}
