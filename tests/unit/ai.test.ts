import { randomUUID } from 'node:crypto'
import { mkdtemp, rmdir, unlink, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AiAssistant, KeyStorageTemporarilyUnavailableError, normalizeAiBaseUrl } from '../../src/main/core/ai'
import { aiInputLimit, type AiProtocol } from '../../src/shared/ai'
import { commandSchema } from '../../src/shared/validation'

const provider = { baseUrl: 'https://model.example.test/v1', model: 'fixture-model' }
const fixtureKey = 'fixture-key-not-a-real-credential'
const chat = 'openai-chat'
const responses = 'openai-responses'
const chatPayload = { choices: [{ message: { content: '复习结果', reasoning_content: '内部推理' } }] }
const notes = '测试笔记'
const studyPrompt = expect.stringContaining('自测题')
const chatBody = { model: provider.model, stream: false, messages: [
 { role: 'system', content: studyPrompt }, { role: 'user', content: notes }
] }
const replyFixtures = [
 { protocol: chat, path: '/chat/completions', body: chatBody, payload: chatPayload },
 { protocol: 'deepseek', path: '/chat/completions', body: chatBody, payload: chatPayload },
 { protocol: responses, path: '/responses', body: { model: provider.model, stream: false, store: false, instructions: studyPrompt, input: notes }, payload: {
  output_text: '不是原始 API 的回复字段',
  output: [
   { type: 'reasoning', summary: [{ type: 'summary_text', text: '内部推理' }] },
   { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '复习' }, { type: 'output_text', text: '结' }] },
   { type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: '拒绝内容' }, { type: 'output_text', text: '果' }] }
  ]
 } },
 { protocol: 'anthropic', path: '/messages', body: { model: provider.model, stream: false, max_tokens: expect.any(Number), system: studyPrompt, messages: [{ role: 'user', content: notes }] }, payload: {
  content: [{ type: 'text', text: '复习' }, { type: 'thinking', thinking: '内部推理' }, { type: 'text', text: '结果' }]
 } }
] satisfies { protocol: AiProtocol; path: string; body: object; payload: object }[]

describe('AI connection and request boundary', () => {
 let directory: string, file: string, assistant: AiAssistant, keyStorage: ConstructorParameters<typeof AiAssistant>[1]

 beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'keyu-ai-test-'))
  file = join(directory, 'ai-provider.json')
  const references = new Map<string, string>()
  keyStorage = {
   isAsyncEncryptionAvailable: async () => true,
   async encryptString(value: string) {
    const reference = randomUUID()
    references.set(reference, value)
    return Buffer.from(reference)
   },
   decryptString: async value => ({ result: references.get(value.toString()) ?? '', shouldReEncrypt: false })
  }
  assistant = new AiAssistant(file, keyStorage)
 })

 afterEach(async () => {
  vi.unstubAllGlobals()
  await unlink(file).catch(() => {})
  await rmdir(directory)
 })

 it.each([
  'file:///v1', 'http://model.example.test/v1', 'http://localhost.example.test/v1',
  'https://user:secret@model.example.test/v1', 'https://model.example.test/v1?key=test', 'https://model.example.test/v1#key'
 ])('rejects unsafe AI base address %s', input => {
  expect(() => normalizeAiBaseUrl(chat, input)).toThrow('模型地址')
 })

 it('accepts loopback, preserves gateway prefixes and normalizes endpoints for the selected protocol', () => {
  expect(normalizeAiBaseUrl(chat, 'http://127.0.0.1:11434/v1/chat/completions/')).toBe('http://127.0.0.1:11434/v1')
  expect(normalizeAiBaseUrl(responses, 'http://[::1]:1234/openai/v1/responses/')).toBe('http://[::1]:1234/openai/v1')
  expect(normalizeAiBaseUrl('anthropic', 'https://api.anthropic.com/')).toBe('https://api.anthropic.com/v1')
  expect(normalizeAiBaseUrl('anthropic', 'https://example.test/relay/v1/messages')).toBe('https://example.test/relay/v1')
  expect(normalizeAiBaseUrl('deepseek', 'https://api.deepseek.com/chat/completions')).toBe('https://api.deepseek.com')
  expect(() => normalizeAiBaseUrl(chat, 'https://model.example.test/v1/responses')).toThrow('与所选协议不匹配')
 })

 it('accepts bounded AI commands and rejects unknown protocols, platform data, custom headers and oversized input', () => {
  for (const { protocol } of replyFixtures) {
   expect(commandSchema.safeParse({ type: 'ai.settings.select', protocol }).success).toBe(true)
   expect(commandSchema.safeParse({ type: 'ai.ask', protocol, mode: 'review', text: '学习笔记' }).success).toBe(true)
  }
  for (const command of [
   { type: 'ai.ask', protocol: chat, mode: 'outline', text: '笔记', accountId: 'fixture' },
   { type: 'ai.ask', protocol: chat, mode: 'explain', text: 'a'.repeat(aiInputLimit + 1) },
   { type: 'ai.ask', protocol: 'unknown', mode: 'outline', text: '笔记' },
   { type: 'ai.settings.save', protocol: chat, ...provider, headers: { Cookie: 'fixture' } },
   { type: 'ai.settings.save', protocol: chat, ...provider, apiKey: `${fixtureKey}\r\nInjected: text` },
   { type: 'ai.test' }, { type: 'ai.settings.clear-key', protocol: 'unknown' },
   { type: 'ai.test', protocol: chat, text: 'Not the connection-test prompt' }
  ]) expect(commandSchema.safeParse(command).success).toBe(false)
 })

 it('keeps keys separate on the same host and clears only the selected profile key', async () => {
  expect(await assistant.settings()).toEqual({ selectedProtocol: chat, connections: {} })
  const saved = await assistant.configure(chat, provider, fixtureKey)
  expect(saved.connections[chat]).toEqual({ ...provider, endpoint: `${provider.baseUrl}/chat/completions`, hasKey: true })
  expect(JSON.stringify(saved)).not.toMatch(/fixture-key|encryptedKey/)
  const sameAddress = await assistant.configure(chat, { baseUrl: `${provider.baseUrl}/chat/completions/`, model: 'another-model' })
  expect(sameAddress.connections[chat]).toMatchObject({ model: 'another-model', hasKey: true })
  const both = await assistant.configure(responses, provider)
  expect(both.connections[responses]).toMatchObject({ hasKey: false })
  const otherKey = `${fixtureKey}-responses`
  await assistant.configure(responses, provider, otherKey)
  await assistant.select(chat)
  const reopened = new AiAssistant(file, keyStorage)
  expect(await reopened.settings()).toMatchObject({ selectedProtocol: chat, connections: { [chat]: { hasKey: true }, [responses]: { hasKey: true } } })
  const atRest = await readFile(file, 'utf8')
  expect(atRest).not.toContain(fixtureKey)
  expect(await reopened.clearKey(chat)).toMatchObject({ connections: { [chat]: { hasKey: false }, [responses]: { hasKey: true } } })
  expect(await reopened.configure(responses, { ...provider, baseUrl: `${provider.baseUrl}/alternate` })).toMatchObject({ connections: { [responses]: { hasKey: false } } })
 })

 it('rejects a copied ciphertext for another protocol or address before any request', async () => {
  await assistant.configure(chat, provider, fixtureKey)
  const saved = JSON.parse(await readFile(file, 'utf8'))
  const fetchModel = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchModel)
  const old = saved.connections[chat]
  saved.connections[responses] = { ...old }
  saved.connections[chat].baseUrl = 'https://other.example.test/v1'
  await writeFile(file, JSON.stringify(saved), 'utf8')
  await expect(assistant.ask(chat, 'outline', notes)).rejects.toThrow('与当前协议和地址不匹配')
  await expect(assistant.ask(responses, 'outline', notes)).rejects.toThrow('与当前协议和地址不匹配')
  expect(fetchModel).not.toHaveBeenCalled()
 })

 it('keeps a legacy key usable only with its OpenAI Chat Completions configuration', async () => {
   const encryptedKey = (await keyStorage.encryptString(JSON.stringify({ baseUrl: provider.baseUrl, apiKey: fixtureKey }))).toString('base64')
  const legacy = JSON.stringify({ ...provider, encryptedKey })
  await writeFile(file, legacy, 'utf8')
  expect(await assistant.settings()).toMatchObject({ selectedProtocol: chat, connections: { [chat]: { ...provider, hasKey: true } } })
  expect(await readFile(file, 'utf8')).toBe(legacy)
  await assistant.configure(responses, provider)
  const fetchModel = vi.fn<typeof fetch>()
   .mockResolvedValueOnce(Response.json(chatPayload))
   .mockResolvedValueOnce(Response.json({ output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '复习结果' }] }] }))
  vi.stubGlobal('fetch', fetchModel)
  await expect(new AiAssistant(file, keyStorage).test(chat)).resolves.toBeNull()
  await expect(assistant.test(responses)).resolves.toBeNull()
  expect(new Headers(fetchModel.mock.calls[0][1]?.headers).get('Authorization')).toBe(`Bearer ${fixtureKey}`)
  expect(new Headers(fetchModel.mock.calls[1][1]?.headers).has('Authorization')).toBe(false)
 })

 it('re-encrypts and persists keys when safeStorage signals a key rotation', async () => {
  const encryptedKey = Buffer.from('legacy-ciphertext')
  const rotatedCiphertext = Buffer.from('rotated-ciphertext')
  const decryptedKey = JSON.stringify({ protocol: chat, baseUrl: provider.baseUrl, apiKey: fixtureKey })
  const decryptString = vi.fn(async (value: Buffer) => value.equals(encryptedKey)
   ? { result: decryptedKey, shouldReEncrypt: true }
   : { result: decryptedKey, shouldReEncrypt: false })
  const encryptString = vi.fn(async () => rotatedCiphertext)
  const rotatingStorage = { ...keyStorage, decryptString, encryptString }
  const rotatingAssistant = new AiAssistant(file, rotatingStorage)
  await rotatingAssistant.configure(chat, provider)
  await writeFile(file, JSON.stringify({
   version: 2,
   selectedProtocol: chat,
   connections: { [chat]: { ...provider, encryptedKey: encryptedKey.toString('base64') } }
  }), 'utf8')
  const fetchModel = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(chatPayload))
  vi.stubGlobal('fetch', fetchModel)

  await expect(rotatingAssistant.test(chat)).resolves.toBeNull()
  expect(decryptString).toHaveBeenCalledTimes(1)
  expect(decryptString).toHaveBeenNthCalledWith(1, encryptedKey)
  expect(encryptString).toHaveBeenCalledExactlyOnceWith(decryptedKey)
  expect(JSON.parse(await readFile(file, 'utf8')).connections[chat].encryptedKey).toBe(rotatedCiphertext.toString('base64'))
  expect(new Headers(fetchModel.mock.calls[0][1]?.headers).get('Authorization')).toBe(`Bearer ${fixtureKey}`)

  await expect(rotatingAssistant.test(chat)).resolves.toBeNull()
  expect(decryptString).toHaveBeenCalledTimes(2)
  expect(encryptString).toHaveBeenCalledTimes(1)
 })

 it('preserves the original ciphertext when safeStorage is temporarily unavailable', async () => {
  const encryptedKey = Buffer.from('existing-ciphertext')
  const saved = JSON.stringify({
   version: 2,
   selectedProtocol: chat,
   connections: { [chat]: { ...provider, encryptedKey: encryptedKey.toString('base64') } }
  })
  const temporarilyUnavailable = new AiAssistant(file, {
   ...keyStorage,
   decryptString: vi.fn().mockRejectedValue(new KeyStorageTemporarilyUnavailableError())
  })
  await writeFile(file, saved, 'utf8')
  const fetchModel = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchModel)

  await expect(temporarilyUnavailable.test(chat)).rejects.toThrow('暂时不可用')
  expect(await readFile(file, 'utf8')).toBe(saved)
  expect(fetchModel).not.toHaveBeenCalled()
 })

 it('does not decrypt or send saved keys when secure storage is unavailable', async () => {
  const encryptedKey = Buffer.from('existing-ciphertext')
  const saved = JSON.stringify({
   version: 2,
   selectedProtocol: chat,
   connections: { [chat]: { ...provider, encryptedKey: encryptedKey.toString('base64') } }
  })
  const decryptString = vi.fn()
  const unavailable = new AiAssistant(file, {
   ...keyStorage,
   isAsyncEncryptionAvailable: async () => false,
   decryptString
  })
  await writeFile(file, saved, 'utf8')
  const fetchModel = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchModel)

  await expect(unavailable.test(chat)).rejects.toThrow('系统加密不可用')
  expect(await readFile(file, 'utf8')).toBe(saved)
  expect(decryptString).not.toHaveBeenCalled()
  expect(fetchModel).not.toHaveBeenCalled()
 })

 it('preserves the original ciphertext when key rotation cannot be persisted', async () => {
  const encryptedKey = Buffer.from('legacy-ciphertext')
  const decryptedKey = JSON.stringify({ protocol: chat, baseUrl: provider.baseUrl, apiKey: fixtureKey })
  const rotatingAssistant = new AiAssistant(file, {
   ...keyStorage,
   decryptString: vi.fn().mockResolvedValue({ result: decryptedKey, shouldReEncrypt: true }),
   encryptString: vi.fn().mockRejectedValue(new Error('temporarily unavailable'))
  })
  await rotatingAssistant.configure(chat, provider)
  const saved = JSON.stringify({
   version: 2,
   selectedProtocol: chat,
   connections: { [chat]: { ...provider, encryptedKey: encryptedKey.toString('base64') } }
  })
  await writeFile(file, saved, 'utf8')
  const fetchModel = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchModel)

  await expect(rotatingAssistant.test(chat)).rejects.toThrow('原有密文已保留')
  expect(await readFile(file, 'utf8')).toBe(saved)
  expect(fetchModel).not.toHaveBeenCalled()
 })

 it.each(replyFixtures)('sends and reads text with $protocol without forwarding session data', async ({ protocol, path, body, payload }) => {
  await assistant.configure(protocol, provider, fixtureKey)
  const fetchModel = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload))
  vi.stubGlobal('fetch', fetchModel)
  await expect(assistant.ask(protocol, 'review', notes)).resolves.toBe('复习结果')
  const [url, options] = fetchModel.mock.calls[0]
  expect(url).toBe(provider.baseUrl + path)
  expect(options).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' })
  const headers = new Headers(options?.headers)
  expect(headers.get('Authorization')).toBe(protocol === 'anthropic' ? null : `Bearer ${fixtureKey}`)
  expect(headers.get('x-api-key')).toBe(protocol === 'anthropic' ? fixtureKey : null)
  expect(headers.get('anthropic-version')).toBe(protocol === 'anthropic' ? '2023-06-01' : null)
  expect(headers.has('Cookie')).toBe(false)
  expect(JSON.parse(String(options?.body))).toEqual(body)
  await expect(assistant.ask(protocol, 'review', `误粘贴 ${fixtureKey}`)).rejects.toThrow('输入内容包含当前 API 密钥')
  expect(fetchModel).toHaveBeenCalledTimes(1)
 })

 it('does not surface a provider error body or accept an oversized reply', async () => {
  await assistant.configure(chat, provider)
  vi.stubGlobal('fetch', vi.fn<typeof fetch>()
   .mockResolvedValueOnce(new Response('raw provider diagnostic', { status: 401 }))
   .mockResolvedValueOnce(new Response('x'.repeat(256 * 1024 + 1))))
  await expect(assistant.ask(chat, 'explain', '概念')).rejects.toThrow(/^模型服务未通过鉴权，请核对 API 密钥和模型权限。$/)
  await expect(assistant.ask(chat, 'explain', '概念')).rejects.toThrow('模型回复太大')
 })

 it('reports when the selected protocol has no visible text', async () => {
  await assistant.configure(responses, provider)
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json(chatPayload)))
  await expect(assistant.test(responses)).rejects.toThrow('请确认接口支持 OpenAI Responses')
 })

 it('does not save plaintext when system key protection is unavailable', async () => {
  const unavailable = new AiAssistant(file, { isAsyncEncryptionAvailable: async () => false, encryptString: vi.fn(), decryptString: vi.fn() })
  await expect(unavailable.configure(chat, provider, fixtureKey)).rejects.toThrow('系统加密不可用')
  expect((await unavailable.settings()).connections).toEqual({})
  expect((await unavailable.configure(chat, provider)).connections[chat]).toMatchObject({ hasKey: false })
 })
})
