export const aiModes = ['explain', 'outline', 'review'] as const
export type AiMode = typeof aiModes[number]
export const aiInputLimit = 6000

export const aiProtocols = ['openai-chat', 'openai-responses', 'anthropic', 'deepseek'] as const
export type AiProtocol = typeof aiProtocols[number]
export const defaultAiProtocol: AiProtocol = 'openai-chat'
export const aiProtocolInfo = {
 'openai-chat': { label: 'OpenAI Chat Completions', baseUrl: 'https://api.openai.com/v1', path: '/chat/completions' },
 'openai-responses': { label: 'OpenAI Responses', baseUrl: 'https://api.openai.com/v1', path: '/responses' },
 anthropic: { label: 'Anthropic Messages', baseUrl: 'https://api.anthropic.com/v1', path: '/messages' },
 deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', path: '/chat/completions' }
} satisfies Record<AiProtocol, { label: string; baseUrl: string; path: string }>

export interface AiConnection { baseUrl: string; model: string }
export interface AiSettings extends AiConnection { endpoint: string; hasKey: boolean }
export interface AiPreferences {
 selectedProtocol: AiProtocol
 connections: Partial<Record<AiProtocol, AiSettings>>
}

export type AiCommand =
 | { type: 'ai.settings.read' }
 | { type: 'ai.settings.select'; protocol: AiProtocol }
 | ({ type: 'ai.settings.save'; protocol: AiProtocol; apiKey?: string } & AiConnection)
 | { type: 'ai.settings.clear-key'; protocol: AiProtocol }
 | { type: 'ai.test'; protocol: AiProtocol }
 | { type: 'ai.ask'; protocol: AiProtocol; mode: AiMode; text: string }
 | { type: 'ai.cancel' }
