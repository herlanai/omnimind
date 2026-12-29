import { useRef, useState } from 'react'
import { Search, SlidersHorizontal, X } from 'lucide-react'
import { Input } from '@/components/ui/liquid'
import { Button } from '@/components/ui/button'

export const swatches: Record<string, string> = {
  红色: '#e85254', 橙色: '#fa9147', 黄色: '#f3cd54', 绿色: '#52b574', 青色: '#46c2c9', 蓝色: '#447be7',
  紫色: '#8966d3', 粉色: '#ec8aba', 棕色: '#956449', 黑色: '#242b37', 灰色: '#9ba5b4', 白色: '#ffffff',
}

const formats = ['PNG', 'JPEG', 'SVG', 'GIF', 'WebP']
const shapes = ['横图', '竖图', '方图']

export function MediaSearch({ query, all, onChange }: {
  query: string
  all: boolean
  onChange: (query: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const tokens = query.trim().split(/\s+/).filter(Boolean)

  function chip(value: string, group?: string[]) {
    const selected = tokens.some(token => token.toLowerCase() === value.toLowerCase())
    return <button type="button" aria-label={value} title={value} key={value}
      aria-pressed={selected} onClick={() => {
        const next = tokens.filter(token => !(group ?? [value]).some(v => token.toLowerCase() === v.toLowerCase()))
        if (!selected) next.push(value)
        onChange(next.join(' '))
      }}>
      {swatches[value] ? <span style={{ background: swatches[value] }} /> : value}
    </button>
  }

  return <>
    <Input ref={field} className="media-search" type="search" maxLength={160} spellCheck={false}
      aria-label={all ? '搜索全部素材' : '搜索当前项目素材'} placeholder="搜索文字、颜色、尺寸"
      value={query} onChange={e => onChange(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing && (query || expanded)) {
          e.preventDefault()
          e.stopPropagation()
          if (query) onChange('')
          else setExpanded(false)
        }
      }}
      leading={<Search size={14} aria-hidden />}
      trailing={<>
        {query && <Button type="button" variant="ghost" size="icon" aria-label="清空搜索"
          onClick={() => { onChange(''); field.current?.focus() }}><X size={13} /></Button>}
        <Button type="button" size="icon" variant="ghost" aria-label="筛选素材" title="筛选素材"
          aria-expanded={expanded} onClick={() => setExpanded(value => !value)}><SlidersHorizontal size={14} /></Button>
      </>} />
    {expanded && <div className="media-filters">
      <div role="group" aria-label="主色" className="media-swatches">{Object.keys(swatches).map(color => chip(color))}</div>
      <div role="group" aria-label="图片格式">{formats.map(format => chip(format, formats))}</div>
      <div role="group" aria-label="图片方向">{shapes.map(shape => chip(shape, shapes))}</div>
      <p>可组合搜索，如「蓝色 PNG」或「海报 1920×1080」</p>
    </div>}
  </>
}
