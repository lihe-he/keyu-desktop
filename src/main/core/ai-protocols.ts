import { z } from 'zod'
import { aiProtocolInfo, type AiProtocol } from '../../shared/ai'

interface ProtocolAdapter {
 authenticate(headers: Headers, key?: string): void
 body(model: string, instruction: string, text: string): object
 readText(payload: unknown): string
}

const chatResponse = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string().nullish() }) })) })
const responsesOutput = z.object({ output: z.array(z.unknown()) })
const responsesMessage = z.object({ type: z.literal('message'), role: z.literal('assistant'), content: z.array(z.unknown()) })
const outputText = z.object({ type: z.literal('output_text'), text: z.string() })
const anthropicResponse = z.object({ content: z.array(z.unknown()) })
const anthropicText = z.object({ type: z.literal('text'), text: z.string() })

function bearer(headers: Headers, key?: string): void {
 if (key) headers.set('Authorization', `Bearer ${key}`)
}

const chatCompletions: ProtocolAdapter = {
 authenticate: bearer,
 body: (model, instruction, text) => ({ model, stream: false, messages: [
  { role: 'system', content: instruction }, { role: 'user', content: text }
 ] }),
 readText: payload => chatResponse.safeParse(payload).data?.choices[0]?.message.content ?? ''
}

const adapters: Record<AiProtocol, ProtocolAdapter> = {
 'openai-chat': chatCompletions,
 deepseek: chatCompletions,
 'openai-responses': {
  authenticate: bearer,
  body: (model, instructions, input) => ({ model, stream: false, store: false, instructions, input }),
  readText(payload) {
   const output = responsesOutput.safeParse(payload).data?.output ?? []
   return output.flatMap(item => responsesMessage.safeParse(item).data?.content ?? [])
    .map(block => outputText.safeParse(block).data?.text ?? '').join('')
  }
 },
 anthropic: {
  authenticate(headers, key) {
   headers.set('anthropic-version', '2023-06-01')
   if (key) headers.set('x-api-key', key)
  },
  body: (model, system, text) => ({ model, max_tokens: 4096, stream: false, system, messages: [{ role: 'user', content: text }] }),
  readText: payload => (anthropicResponse.safeParse(payload).data?.content ?? [])
   .map(block => anthropicText.safeParse(block).data?.text ?? '').join('')
 }
}

export function aiEndpoint(protocol: AiProtocol, baseUrl: string): string {
 return baseUrl + aiProtocolInfo[protocol].path
}

export function buildAiRequest(protocol: AiProtocol, model: string, instruction: string, text: string, key?: string) {
 const adapter = adapters[protocol]
 const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'application/json' })
 adapter.authenticate(headers, key)
 return { headers, body: JSON.stringify(adapter.body(model, instruction, text)) }
}

export function readAiText(protocol: AiProtocol, payload: unknown): string {
 return adapters[protocol].readText(payload).trim()
}
