import { randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { aiProtocolInfo, aiProtocols, defaultAiProtocol, type AiConnection, type AiMode, type AiPreferences, type AiProtocol } from '../../shared/ai'
import { aiConnectionSchema, aiKeySchema, aiProtocolSchema } from '../../shared/validation'
import { aiEndpoint, buildAiRequest, readAiText } from './ai-protocols'

interface KeyStorage {
 isAsyncEncryptionAvailable(): Promise<boolean>
 encryptString(value: string): Promise<Buffer>
 decryptString(value: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>
}

export class KeyStorageTemporarilyUnavailableError extends Error {}

const responseByteLimit = 256 * 1024
const outputLimit = 16_000
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]'])
const endpointPaths = [...new Set(aiProtocols.map(protocol => aiProtocolInfo[protocol].path))]
const storedConnectionSchema = aiConnectionSchema.extend({ encryptedKey: z.string().min(1).max(8192).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional() }).strict()
const storedPreferencesSchema = z.object({
 version: z.literal(2), selectedProtocol: aiProtocolSchema, connections: z.partialRecord(aiProtocolSchema, storedConnectionSchema)
}).strict()
const boundKeySchema = aiConnectionSchema.pick({ baseUrl: true }).extend({ protocol: aiProtocolSchema.optional(), apiKey: aiKeySchema }).strict()
type StoredConnection = z.infer<typeof storedConnectionSchema>
type StoredPreferences = z.infer<typeof storedPreferencesSchema>
const instructions: Record<AiMode, string> = {
 explain: '你是学习辅导员。用中文解释用户提供的概念或笔记，先给直观说明，再给一个简单例子；信息不足时明确指出。',
 outline: '你是学习辅导员。根据用户提供的内容，用中文整理复习提纲，列出重点、概念之间的联系和需要回顾的问题；不要补写没有依据的笔记。',
 review: '你是学习辅导员。根据用户提供的笔记，用中文生成三到五道自测题。先列题目，最后另列参考答案与简要解析。'
}

export function normalizeAiBaseUrl(protocol: AiProtocol, input: string): string {
 const invalid = '请输入无账号、查询参数或片段的 HTTPS 模型地址。本机模型也可以使用 localhost、127.0.0.1 或 [::1] 的 HTTP 地址。'
 if (!/^https?:\/\//i.test(input) || /[\s?#\\\u0000-\u001f\u007f]/.test(input)) throw new Error(invalid)
 let address: URL
 try { address = new URL(input) } catch { throw new Error(invalid) }
 if (address.username || address.password || (address.protocol !== 'https:' && (address.protocol !== 'http:' || !loopbackHosts.has(address.hostname)))) throw new Error(invalid)
 const suffix = aiProtocolInfo[protocol].path
 let path = address.pathname.replace(/\/+$/, '')
 if (path.endsWith(suffix)) path = path.slice(0, -suffix.length).replace(/\/+$/, '')
 if (endpointPaths.some(endpoint => path.endsWith(endpoint))) throw new Error('地址中的接口路径与所选协议不匹配，请核对协议或填写基础地址。')
 if (!path && protocol === 'anthropic' && address.origin === 'https://api.anthropic.com') return aiProtocolInfo.anthropic.baseUrl
 const baseUrl = address.origin + path
 if (baseUrl.length > 512) throw new Error('模型地址太长，请缩短后再保存。')
 return baseUrl
}

class ModelReplyError extends Error {}

async function readPayload(response: Response): Promise<unknown> {
 if (!response.body) throw new ModelReplyError('模型服务没有返回文字，请检查地址、模型及接口类型。')
 const reader = response.body.getReader(), decoder = new TextDecoder()
 let size = 0, raw = ''
 try {
  for (;;) {
   const { done, value } = await reader.read()
   if (done) break
   size += value.byteLength
   if (size > responseByteLimit) {
    void reader.cancel().catch(() => {})
    throw new ModelReplyError('模型回复太大，请把内容拆分成几次发送。')
   }
   raw += decoder.decode(value, { stream: true })
  }
 } finally { reader.releaseLock() }
 try { return JSON.parse(raw + decoder.decode()) as unknown } catch { throw new ModelReplyError('模型服务没有返回有效 JSON，请检查接口地址。') }
}

function emptyPreferences(): StoredPreferences {
 return { version: 2, selectedProtocol: defaultAiProtocol, connections: {} }
}

function publicSettings(value: StoredPreferences): AiPreferences {
 const connections: AiPreferences['connections'] = {}
 for (const protocol of aiProtocols) {
  const connection = value.connections[protocol]
  if (!connection) continue
  const { baseUrl, model } = connection
  connections[protocol] = { baseUrl, model, endpoint: aiEndpoint(protocol, baseUrl), hasKey: Boolean(connection.encryptedKey) }
 }
 return { selectedProtocol: value.selectedProtocol, connections }
}

export class AiAssistant {
 private busy = false
 private requestController: AbortController | null = null

 constructor(private file: string, private keyStorage: KeyStorage) {}

 private async read(ignoreInvalid = false): Promise<StoredPreferences> {
  let raw: string
  try { raw = await readFile(this.file, 'utf8') } catch (error) {
   if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyPreferences()
   throw new Error('无法读取本地模型配置，请检查应用数据目录。')
  }
  try {
   const parsed: unknown = JSON.parse(raw)
   const value = storedPreferencesSchema.safeParse(parsed).data ?? {
    ...emptyPreferences(), connections: { 'openai-chat': storedConnectionSchema.parse(parsed) }
   }
   for (const protocol of aiProtocols) {
    const connection = value.connections[protocol]
    if (connection) connection.baseUrl = normalizeAiBaseUrl(protocol, connection.baseUrl)
   }
   return value
  } catch {
   if (ignoreInvalid) return emptyPreferences()
   throw new Error('本地模型配置无法解析，请重新填写并保存。')
  }
 }

 private async write(value: StoredPreferences): Promise<AiPreferences> {
  const pendingFile = `${this.file}.${randomUUID()}.tmp`
  try {
   await writeFile(pendingFile, JSON.stringify(value), { encoding: 'utf8', flag: 'wx', mode: 0o600 })
   await rename(pendingFile, this.file)
  } catch {
   await unlink(pendingFile).catch(() => {})
   throw new Error('无法保存本地模型配置，请检查应用数据目录后重试。')
  }
  return publicSettings(value)
 }

 private async exclusive<T>(run: () => Promise<T>): Promise<T> {
  if (this.busy) throw new Error('AI 助手正在处理另一项操作，请稍后重试。')
  this.busy = true
  try { return await run() } finally { this.busy = false }
 }

 async settings(): Promise<AiPreferences> {
  return publicSettings(await this.read())
 }

 async select(protocol: AiProtocol): Promise<AiPreferences> {
  return this.exclusive(async () => {
   const current = await this.read()
   return current.selectedProtocol === protocol ? publicSettings(current) : this.write({ ...current, selectedProtocol: protocol })
  })
 }

 async configure(protocol: AiProtocol, connection: AiConnection, apiKey?: string): Promise<AiPreferences> {
  const baseUrl = normalizeAiBaseUrl(protocol, connection.baseUrl), model = connection.model
  return this.exclusive(async () => {
   const current = await this.read(true)
   const previous = current.connections[protocol]
   let encryptedKey = previous?.baseUrl === baseUrl ? previous.encryptedKey : undefined
   if (apiKey) {
    try {
     if (!await this.keyStorage.isAsyncEncryptionAvailable()) throw new Error()
     encryptedKey = (await this.keyStorage.encryptString(JSON.stringify({ protocol, baseUrl, apiKey }))).toString('base64')
    } catch { throw new Error('系统加密不可用，无法保存 API 密钥。可以改用无需密钥的本地模型。') }
   }
   current.connections[protocol] = { baseUrl, model, encryptedKey }
   current.selectedProtocol = protocol
   return this.write(current)
  })
 }

 async clearKey(protocol: AiProtocol): Promise<AiPreferences> {
  return this.exclusive(async () => {
   const current = await this.read()
   const connection = current.connections[protocol]
   if (!connection?.encryptedKey) return publicSettings(current)
   delete connection.encryptedKey
   return this.write(current)
  })
 }

 private async keyFor(protocol: AiProtocol, settings: StoredConnection): Promise<string | undefined> {
  if (!settings.encryptedKey) return undefined
  if (!await this.keyStorage.isAsyncEncryptionAvailable()) throw new Error('系统加密不可用，已保存 API 密钥未修改。')
  const encryptedKey = Buffer.from(settings.encryptedKey, 'base64')
  let decryptedKey: Awaited<ReturnType<KeyStorage['decryptString']>>
  try { decryptedKey = await this.keyStorage.decryptString(encryptedKey) } catch (error) {
   if (error instanceof KeyStorageTemporarilyUnavailableError) {
    throw new Error('系统加密服务暂时不可用，现有密钥未修改；请稍后重试。')
   }
   throw new Error('无法解锁已保存的 API 密钥；当前配置未修改，请稍后重试。')
  }
  let value: z.infer<typeof boundKeySchema>
  try {
   value = boundKeySchema.parse(JSON.parse(decryptedKey.result))
  } catch {
   throw new Error('已保存的 API 密钥格式无效，当前配置未修改。')
  }
  // The single-protocol prototype bound keys to the Chat Completions address only.
  if ((value.protocol ?? defaultAiProtocol) !== protocol || value.baseUrl !== settings.baseUrl) {
   throw new Error('已保存的 API 密钥与当前协议和地址不匹配，当前配置未修改。')
  }
  if (decryptedKey.shouldReEncrypt) {
   try {
    const rotatedCiphertext = await this.keyStorage.encryptString(decryptedKey.result)
    const current = await this.read()
    const connection = current.connections[protocol]
    if (!connection || connection.encryptedKey !== settings.encryptedKey || connection.baseUrl !== settings.baseUrl) throw new Error()
    connection.encryptedKey = rotatedCiphertext.toString('base64')
    await this.write(current)
   } catch {
    throw new Error('系统加密暂不可用，密钥轮换未完成；原有密文已保留，请稍后重试。')
   }
  }
  return value.apiKey
 }

 ask(protocol: AiProtocol, mode: AiMode, text: string): Promise<string> { return this.request(protocol, instructions[mode], text) }

 async test(protocol: AiProtocol): Promise<null> {
  await this.request(protocol, '只用一句话确认模型可以回复文字。', '请回复：连接正常。')
  return null
 }

 cancel(): void { this.requestController?.abort() }

 private async request(protocol: AiProtocol, instruction: string, text: string): Promise<string> {
  return this.exclusive(async () => {
   const controller = new AbortController()
   this.requestController = controller
   const timeout = AbortSignal.timeout(45_000)
   try {
    const settings = (await this.read()).connections[protocol]
    if (!settings) throw new Error('请先保存当前协议的模型连接设置。')
    const key = await this.keyFor(protocol, settings)
    if (key && text.includes(key)) throw new Error('输入内容包含当前 API 密钥，请移除后再发送。')
    try {
     const response = await fetch(aiEndpoint(protocol, settings.baseUrl), {
      ...buildAiRequest(protocol, settings.model, instruction, text, key),
      method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.any([controller.signal, timeout])
     })
     if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      const status = response.status
      if (status === 401 || status === 403) throw new ModelReplyError('模型服务未通过鉴权，请核对 API 密钥和模型权限。')
      if (status === 404) throw new ModelReplyError('找不到模型接口，请核对基础地址（部分服务需要 /v1）与模型名称。')
      if (status === 429) throw new ModelReplyError('模型请求达到频率限制或额度不足，请稍后重试或检查额度。')
      throw new ModelReplyError(`模型服务返回 HTTP ${status}，请检查服务地址、模型名称和服务状态。`)
     }
     const answer = readAiText(protocol, await readPayload(response))
     if (!answer) throw new ModelReplyError(`模型没有返回文字，请确认接口支持 ${aiProtocolInfo[protocol].label}，且所选模型可以输出文字。`)
     const displayed = key ? answer.replaceAll(key, '[已隐藏 API 密钥]') : answer
     return displayed.length > outputLimit ? `${displayed.slice(0, outputLimit)}\n\n（回复仅显示前 ${outputLimit} 个字符）` : displayed
    } catch (error) {
     if (controller.signal.aborted) throw new Error('已停止等待模型回复。')
     if (timeout.aborted) throw new Error('等待模型回复超时，请检查服务或缩短输入后重试。')
     if (error instanceof ModelReplyError) throw error
     throw new Error('无法连接模型服务，请核对地址、网络与证书。若服务重定向，请填写最终地址。')
    }
   } finally { this.requestController = null }
  })
 }
}
