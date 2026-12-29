import { useState } from 'react'
import { Check, ChevronDown, Image, KeyRound, RotateCcw, Sparkles } from 'lucide-react'
import { Input, SegmentedControl, Select } from '@/components/ui/liquid'
import { Button } from '@/components/ui/button'
import { rpc, type AISettings } from '@/lib/studio'
import './model-controls.css'

export type AssistantMode = 'edit' | 'chat' | 'image'
export const effortLabels: Record<string, string> = { '': '模型默认', low: '低', medium: '中', high: '高', max: '最高' }

export function ModelControls({ ai, mode, onMode, onSettings, disabled }: {
  ai: AISettings
  mode: AssistantMode
  onMode: (mode: AssistantMode) => void
  onSettings: (image: boolean) => void
  disabled: boolean
}) {
  const image = mode === 'image'
  const model = image ? ai.imageModel : ai.model
  return <div className="model-controls">
    <div className="composer-select">
      <Select disabled={disabled} aria-label="助手模式" value={mode} onChange={event => onMode(event.currentTarget.value as AssistantMode)}>
        <option value="edit">创作</option>
        <option value="chat">问答</option>
        <option value="image">生图</option>
      </Select>
    </div>
    <Button type="button" variant="ghost" size="sm" className="model-settings-button"
      title={'OmniX · ' + model} aria-label={'模型设置 · ' + model} onClick={() => onSettings(image)}>
      <span>{model}</span><ChevronDown size={12} />
    </Button>
  </div>
}

const defaults = {
  baseURL: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  imageModel: 'doubao-seedream-5-5-261028',
  imageEndpoint: 'https://ark.cn-beijing.volces.com/api/v3/images/generations',
}

export function ModelSettings({ settings, image, onSaved }: {
  settings: AISettings
  image: boolean
  onSaved: (settings: AISettings) => void
}) {
  const [drawing, setDrawing] = useState(image)
  const [draft, setDraft] = useState({
    model: settings.model, effort: settings.effort || '', baseURL: settings.baseURL,
    imageModel: settings.imageModel, imageEndpoint: settings.imageEndpoint,
    apiKey: '', imageKey: '', clearKey: false, clearImageKey: false,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(settings.warning || '')
  const model = drawing ? 'imageModel' : 'model'
  const address = drawing ? 'imageEndpoint' : 'baseURL'
  const secret = drawing ? 'imageKey' : 'apiKey'
  const clear = drawing ? 'clearImageKey' : 'clearKey'
  const source = drawing ? settings.imageKeySource : settings.keySource
  const changed = settings[address] !== draft[address].trim()
  const hasKey = !changed && source && !draft[clear]
  const environment = drawing ? 'ARK_API_KEY' : 'DEEPSEEK_API_KEY'
  const keyHint = hasKey ? source === 'env' ? '正在使用 ' + environment : '已保存，留空保留原密钥'
    : draft[clear] ? '保存后移除本机密钥' : '输入 API Key'
  function update(patch: Partial<typeof draft>) {
    setError('')
    setDraft(old => ({ ...old, ...patch }))
  }

  async function save() {
    if (busy) return
    for (const isImage of [false, true]) {
      const id = isImage ? draft.imageModel : draft.model
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,127}$/.test(id.trim())) {
        setDrawing(isImage)
        setError('请输入有效的模型 ID')
        return
      }
    }
    setBusy(true)
    try { onSaved(await rpc<AISettings>('ai.configure', draft)) }
    catch (err) { setError(err instanceof Error ? err.message : '保存设置失败') }
    finally { setBusy(false) }
  }

  return <form className="modal-content omnix-settings" autoComplete="off" onSubmit={event => { event.preventDefault(); void save() }}>
    <SegmentedControl aria-label="模型类别" value={drawing ? 'image' : 'text'}
      items={[{ value: 'text', label: '文字与视觉' }, { value: 'image', label: '图片生成' }]}
      onValueChange={next => { setDrawing(next === 'image'); setError('') }} />
    <div className="model-provider">
      {drawing ? <Image size={17} /> : <Sparkles size={17} />}
      <strong>{drawing ? 'OmniX · 方舟 Seedream' : 'OmniX · DeepSeek 兼容接口'}</strong>
      <Button variant="ghost" size="sm" type="button" onClick={() => update({
        [model]: defaults[model], [address]: defaults[address], [secret]: '', [clear]: false, ...(!drawing && { effort: '' }),
      })}><RotateCcw size={13} />恢复默认</Button>
    </div>
    <div key={model} className="model-fields">
      <div className="model-id-row">
        <label>模型 ID
          <Input required value={draft[model]} onChange={e => update({ [model]: e.target.value })} maxLength={128} spellCheck={false}
            placeholder={defaults[model]} aria-label={drawing ? '图片模型 ID' : '文字模型 ID'} />
        </label>
        {!drawing && <div className="model-effort">推理强度
          <Select aria-label="推理强度" value={draft.effort} onChange={e => update({ effort: e.target.value })}>
            {['', 'low', 'high', 'max'].map(value => <option key={value} value={value}>{effortLabels[value]}</option>)}
          </Select>
        </div>}
      </div>
      {!drawing && <div className="model-presets">
        {['deepseek-flash', 'deepseek-v4-pro'].map(id =>
          <button type="button" key={id} aria-pressed={draft.model === id} onClick={() => update({ model: id })}>{id}</button>)}
        <span>也可直接输入自定义 ID</span>
      </div>}
      <label>{drawing ? '图片生成接口地址' : '服务地址 · Base URL'}
        <Input required type="url" spellCheck={false} maxLength={1024} placeholder={defaults[address]}
          value={draft[address]} onChange={e => update({ [address]: e.target.value, [secret]: '', [clear]: false })} />
      </label>
      <div className="model-secret">
        <div><label htmlFor="model-secret"><KeyRound size={13} />API Key</label>
          {source === 'saved' && !changed && <button type="button"
            onClick={() => update({ [secret]: '', [clear]: !draft[clear] })}>{draft[clear] ? '撤销移除' : '移除密钥'}</button>}
        </div>
        <Input id="model-secret" type="password" autoComplete="new-password" maxLength={4096}
          value={draft[secret]} placeholder={keyHint} onChange={e => update({ [secret]: e.target.value, [clear]: false })} />
        {changed && source && <small>服务地址已更改，请重新填写密钥。保存后原地址的本机密钥会被移除。</small>}
      </div>
    </div>
    <p>{drawing ? '图片会自动加入项目素材库。带附件生图时，文字模型会先整理提示词。' : '创作和问答会把作品内容、近期对话及附件发给所选模型。识图需要模型支持视觉输入。'}</p>
    {error && <div className="editor-form-error" role="alert">{error}</div>}
    <footer><small>密钥仅保存在本机配置文件中</small>
      <Button type="submit" disabled={busy}><Check size={15} />{busy ? '保存中…' : '保存设置'}</Button>
    </footer>
  </form>
}
