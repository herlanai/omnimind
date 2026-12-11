import { OmniWebStreams } from './omniweb.gen'
import type { Message } from './studio'

type DocumentKey = { project: string; id: string }
type AgentFrame = { text: string; replace?: boolean }
type AgentResult = { done: boolean; error?: string; reply: { user: Message; assistant: Message } }

export async function watchAgent(key: DocumentKey, onFrame: (frame: AgentFrame) => void) {
  const streams = new OmniWebStreams<{
    'agent.watch': { input: DocumentKey; value: AgentFrame; output: AgentResult }
  }>()
  try {
    const channel = streams.call('agent.watch', key, { readyTimeoutMs: 10000 })
    for await (const frame of channel) if (frame.text || frame.replace) onFrame(frame)
    return await channel.result
  } finally {
    streams.close()
  }
}

// The CLI outputs structured JSON for editable proposals. Read the complete
// characters of the proposal string as its JSON escapes arrive.
export function liveProposal(response: string): string {
  const start = response.indexOf('{')
  if (start < 0) return ''
  const object = response.slice(start)
  const match = /^\{\s*(?:"message"\s*:\s*"(?:[^"\\]|\\.)*"\s*,\s*)?"proposal"\s*:\s*"/.exec(object)
  if (!match) return ''
  const prefix = /^(?:[^"\\\x00-\x1F]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*/.exec(object.slice(match[0].length))?.[0]
  try { return prefix ? JSON.parse('"' + prefix + '"') as string : '' } catch { return '' }
}
