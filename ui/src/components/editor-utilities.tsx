import { useMemo, useState } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/liquid'
import type { EditorPanel } from './editor-toolbar'

export function EditorUtility({ editor, panel, onClose }: { editor: Editor; panel: EditorPanel; onClose: () => void }) {
  return panel === 'find' ? <FindPanel editor={editor} onClose={onClose} /> :
    <OutlinePanel editor={editor} onClose={onClose} />
}

function useEditorDocument(editor: Editor) {
  return useEditorState({
    editor,
    selector: ({ editor }) => editor.state.doc,
    equalityFn: (previous, next) => previous === next,
  })
}

function OutlinePanel({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const document = useEditorDocument(editor)
  const headings = useMemo(() => {
    const results: { level: number; title: string; pos: number }[] = []
    document.descendants((node, pos) => {
      if (node.type.name === 'heading') {
        const title = node.textBetween(0, node.content.size, '', (leaf) => String(leaf.attrs.latex ?? ''))
        results.push({ level: node.attrs.level, title, pos })
      }
    })
    return results
  }, [document])
  return <div className="editor-contextbar editor-outline" aria-label="文章目录">
    <div className="editor-panel-heading"><strong>文章目录</strong>
      <Button size="icon" variant="ghost" aria-label="关闭文章目录" onClick={onClose}><X size={15} /></Button>
    </div>
    {headings.length ? <ol className="scrollbar">{headings.map(({ level, title, pos }) => <li key={pos}>
      <button type="button" style={{ paddingInlineStart: (level - 1) * 12 + 8 }}
        onClick={() => editor.chain().focus().setTextSelection(pos + 1).scrollIntoView().run()}>{title || '空标题'}</button>
    </li>)}</ol> : <p>添加标题后会在这里显示。</p>}
  </div>
}

function FindPanel({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const document = useEditorDocument(editor)
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [active, setActive] = useState(-1)
  const matches = useMemo(() => {
    const locations: { from: number; to: number }[] = []
    if (!query) return locations
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
    document.descendants((node, pos) => {
      if (!node.isTextblock) return
      // A placeholder occupies the same position as a leaf node. It protects
      // formulas and other inline objects from ordinary text replacement.
      const text = node.textBetween(0, node.content.size, '', '\uFFFC')
      for (const match of text.matchAll(pattern)) {
        const from = pos + 1 + match.index
        if (!match[0].includes('\uFFFC')) locations.push({ from, to: from + match[0].length })
      }
      return false
    })
    return locations
  }, [document, query])
  const current = matches[active]
  function jump(step: number) {
    if (!matches.length) return
    const index = (matches.length + (active < 0 && step < 0 ? 0 : active) + step) % matches.length
    const next = matches[index]
    if (!next) return
    setActive(index)
    editor.chain().setTextSelection(next).scrollIntoView().run()
  }
  function replace(all: boolean) {
    const targets = all ? [...matches].reverse() : current ? [current] : []
    if (!targets.length) return
    const transaction = editor.state.tr
    for (const { from, to } of targets) transaction.insertText(replacement, from, to)
    editor.view.dispatch(transaction)
    setActive(-1)
  }
  return <div className="editor-contextbar editor-find" role="search" aria-label="查找替换"
    onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onClose(); editor.commands.focus() } }}>
    <Input className="utility-input" autoFocus aria-label="查找文字" placeholder="查找文字" value={query}
      onChange={(event) => { setQuery(event.currentTarget.value); setActive(-1) }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); jump(event.shiftKey ? -1 : 1) }
      }} />
    <span role="status">{current ? `${active + 1} / ${matches.length}` : `${matches.length} 处`}</span>
    <Button variant="ghost" size="icon" aria-label="上一处" disabled={!matches.length} onClick={() => jump(-1)}><ArrowUp size={14} /></Button>
    <Button variant="ghost" size="icon" aria-label="下一处" disabled={!matches.length} onClick={() => jump(1)}><ArrowDown size={14} /></Button>
    <Input className="utility-input" aria-label="替换为" placeholder="替换为" value={replacement} onChange={(event) => setReplacement(event.currentTarget.value)} />
    <Button variant="outline" size="sm" disabled={!current} onClick={() => replace(false)}>替换</Button>
    <Button variant="outline" size="sm" disabled={!matches.length} onClick={() => replace(true)}>全部替换</Button>
    <Button variant="ghost" size="icon" aria-label="关闭查找" onClick={onClose}><X size={15} /></Button>
  </div>
}
