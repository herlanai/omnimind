import type { Editor, JSONContent } from '@tiptap/react'

// Tiptap escapes its built-in delimiters. Protect literal text from being
// reparsed as our added math or highlight syntax, without changing formula
// attributes, code or link destinations.
export function editorMarkdown(editor: Editor, content: JSONContent = editor.getJSON()) {
  if (!editor.markdown) return ''
  const marker = 'omnimind' + crypto.randomUUID().replaceAll('-', '')
  const dollar = marker + 'dollar'
  const equals = marker + 'equals'

  function protect(node: JSONContent): JSONContent {
    if (node.type === 'codeBlock') return node
    if (node.type === 'text' && node.text && !node.marks?.some((mark) => mark.type === 'code')) {
      const text = node.text.replaceAll('$', dollar).replaceAll('==', equals)
      return text === node.text ? node : { ...node, text }
    }
    return node.content ? { ...node, content: node.content.map((child) => protect(child)) } : node
  }

  return editor.markdown.serialize(protect(content)).replaceAll(dollar, '\\$').replaceAll(equals, '\\=\\=')
}
