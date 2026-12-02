<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { FlaskConical, Link2, LoaderCircle, Send, Sparkles } from 'lucide-vue-next'
import { aiInputLimit, aiProtocolInfo, aiProtocols, defaultAiProtocol, type AiCommand, type AiMode, type AiPreferences, type AiProtocol } from '../../../shared/ai'

const modes: { id: AiMode; label: string; placeholder: string }[] = [
 { id: 'explain', label: '解释概念', placeholder: '例如：为什么用二分查找前要先排序？' },
 { id: 'outline', label: '整理复习提纲', placeholder: '粘贴你自己整理的笔记、关键词或章节要点。' },
 { id: 'review', label: '生成自测题', placeholder: '粘贴你想复习的笔记，助手会根据这些内容出题。' }
]
const preferences = ref<AiPreferences>({ selectedProtocol: defaultAiProtocol, connections: {} })
const protocol = ref<AiProtocol>(defaultAiProtocol)
const protocolInfo = computed(() => aiProtocolInfo[protocol.value])
const settings = computed(() => preferences.value.connections[protocol.value])
const baseUrl = ref(protocolInfo.value.baseUrl), model = ref(''), apiKey = ref('')
const mode = ref<AiMode>('explain'), input = ref(''), reply = ref('')
const phase = ref<'loading' | 'switching' | 'saving' | 'testing' | 'asking' | null>('loading')
const connectionError = ref(''), connectionMessage = ref(''), requestError = ref('')
const dirty = computed(() => baseUrl.value.trim() !== (settings.value?.baseUrl ?? protocolInfo.value.baseUrl) || model.value.trim() !== (settings.value?.model ?? '') || Boolean(apiKey.value.trim()))
const canSend = computed(() => Boolean(settings.value) && !dirty.value && phase.value === null)
const canSave = computed(() => !phase.value && dirty.value && Boolean(baseUrl.value.trim() && model.value.trim()))
const requesting = computed(() => phase.value === 'testing' || phase.value === 'asking')
const inputHint = computed(() => modes.find(item => item.id === mode.value)?.placeholder ?? '')

function errorMessage(error: unknown) { return error instanceof Error ? error.message : '操作未完成，请稍后重试。' }

async function invoke<T>(command: AiCommand): Promise<T> {
 const result = await window.campus.command<T>(command).catch(() => { throw new Error('应用暂时未响应，请稍后重试。') })
 if (!result.ok) throw new Error(result.error)
 return result.data
}

function loadForm(value: AiPreferences) {
 preferences.value = value
 protocol.value = value.selectedProtocol
 baseUrl.value = settings.value?.baseUrl ?? protocolInfo.value.baseUrl
 model.value = settings.value?.model ?? ''
 apiKey.value = ''
}

onMounted(async () => {
 try { loadForm(await invoke<AiPreferences>({ type: 'ai.settings.read' })) }
 catch (error) { connectionError.value = errorMessage(error) }
 finally { phase.value = null }
})
onUnmounted(() => { if (requesting.value) void stop() })

async function switchProtocol(event: Event) {
 const select = event.currentTarget as HTMLSelectElement
 const nextProtocol = select.value as AiProtocol
 if (phase.value || nextProtocol === protocol.value) { select.value = protocol.value; return }
 if (dirty.value) {
  select.value = protocol.value
  connectionError.value = connectionMessage.value = '请先保存当前修改，再切换接口协议。'
  return
 }
 phase.value = 'switching'
 connectionError.value = connectionMessage.value = ''
 try {
  loadForm(await invoke<AiPreferences>({ type: 'ai.settings.select', protocol: nextProtocol }))
  reply.value = requestError.value = ''
 } catch (error) {
  protocol.value = preferences.value.selectedProtocol
  select.value = protocol.value
  connectionError.value = errorMessage(error)
 } finally { phase.value = null }
}

async function editConnection(clearKey = false) {
 if (clearKey ? !settings.value?.hasKey || !canSend.value : !canSave.value) return
 phase.value = 'saving'
 connectionError.value = connectionMessage.value = ''
 try {
  const value = await invoke<AiPreferences>(clearKey ? { type: 'ai.settings.clear-key', protocol: protocol.value } : {
   type: 'ai.settings.save', protocol: protocol.value, baseUrl: baseUrl.value, model: model.value, apiKey: apiKey.value.trim() || undefined
  })
  loadForm(value)
  if (!clearKey) reply.value = requestError.value = ''
  connectionMessage.value = clearKey ? '已清除本机保存的密钥。' : '模型配置已保存。'
 } catch (error) { connectionError.value = errorMessage(error) }
 finally { phase.value = null }
}

async function testConnection() {
 if (!canSend.value) return
 phase.value = 'testing'
 connectionError.value = connectionMessage.value = ''
 try {
  await invoke({ type: 'ai.test', protocol: protocol.value })
  connectionMessage.value = '连接成功，模型已返回文字。'
 } catch (error) { connectionError.value = errorMessage(error) }
 finally { phase.value = null }
}

async function send() {
 if (!canSend.value || !input.value.trim()) return
 phase.value = 'asking'
 requestError.value = reply.value = ''
 try { reply.value = await invoke<string>({ type: 'ai.ask', protocol: protocol.value, mode: mode.value, text: input.value }) }
 catch (error) { requestError.value = errorMessage(error) }
 finally { phase.value = null }
}

async function stop() {
 try { await invoke({ type: 'ai.cancel' }) } catch {}
}
</script>

<template>
 <div class="page ai-page">
  <div class="page-heading">
   <div><p class="eyebrow">AI STUDY SPACE</p><h1>AI 学习助手</h1><p class="subtitle">解释难懂的概念，把笔记整理成复习提纲或自测题。</p></div>
   <span v-if="phase !== 'loading'" :class="['badge',settings && !dirty ? 'green' : 'neutral']">{{ !settings ? '待配置' : dirty ? '有未保存的修改' : '模型已配置' }}</span>
  </div>

  <div class="ai-layout">
   <section class="panel ai-panel" aria-labelledby="ai-connection-title">
    <h2 id="ai-connection-title"><Link2 :size="17"/>模型连接</h2>
    <p class="muted ai-intro">每种协议独立保存配置。选择服务支持的协议，再填写模型 ID。</p>
    <form @submit.prevent="editConnection()">
     <fieldset :disabled="Boolean(phase)">
      <label class="field">接口协议<select :value="protocol" @change="switchProtocol"><option v-for="id in aiProtocols" :key="id" :value="id">{{ aiProtocolInfo[id].label }}</option></select></label>
      <label class="field">API 基础地址<input v-model="baseUrl" type="text" inputmode="url" maxlength="512" required :placeholder="protocolInfo.baseUrl" autocomplete="off" spellcheck="false"/></label>
      <label class="field">模型名称<input v-model="model" type="text" maxlength="120" required placeholder="填写服务方提供的模型 ID" autocomplete="off" spellcheck="false"/></label>
      <label class="field">API 密钥<input v-model="apiKey" type="password" maxlength="1024" :placeholder="settings?.hasKey ? '已保存，留空时保留同一地址的密钥' : '服务不要求密钥时留空'" autocomplete="new-password"/></label>
     </fieldset>
     <p v-if="dirty" class="muted ai-key-help">切换协议前请保存要保留的修改。</p>
     <p v-else-if="settings?.hasKey" class="muted ai-key-help">更换服务地址后需要重新填写密钥。</p>
     <div class="ai-actions">
      <button class="button primary" type="submit" :disabled="!canSave">保存配置</button>
      <button class="button" type="button" :disabled="!canSend" @click="testConnection"><FlaskConical :size="15"/>测试连接</button>
      <button v-if="settings?.hasKey" class="text-button" type="button" :disabled="!canSend" @click="editConnection(true)">清除密钥</button>
     </div>
    </form>
    <p v-if="connectionError" class="ai-error" role="alert">{{ connectionError }}</p>
    <p v-if="connectionMessage || phase === 'testing'" class="ai-status" role="status">{{ phase === 'testing' ? '正在发送固定示例，等待模型回复…' : connectionMessage }}</p>
    <button v-if="phase === 'testing'" class="button compact ai-stop" type="button" @click="stop">停止等待</button>
   </section>

   <section class="panel ai-panel" aria-labelledby="ai-study-title">
    <h2 id="ai-study-title"><Sparkles :size="17"/>我的复习内容</h2>
    <form class="ai-compose" @submit.prevent="send">
     <label class="field">学习方式<select v-model="mode" :disabled="phase === 'asking'"><option v-for="item in modes" :key="item.id" :value="item.id">{{ item.label }}</option></select></label>
     <label class="field">笔记或问题<textarea v-model="input" :placeholder="inputHint" :maxlength="aiInputLimit" :disabled="phase === 'asking'" rows="6" required/></label>
     <div class="ai-text-meta muted"><span>发送你填写的文字和所选学习方式的提示。</span><span>{{ input.length }} / {{ aiInputLimit }}</span></div>
     <p v-if="settings && !dirty" class="ai-destination muted">{{ protocolInfo.label }} · {{ settings.model }}<br/>发送至 <strong>{{ settings.endpoint }}</strong></p>
     <p v-else class="ai-destination muted">{{ settings ? '请先保存修改，再将文字发送给模型。' : '保存模型配置后即可发送。' }}</p>
     <div class="ai-actions">
      <button class="button primary" type="submit" :disabled="!canSend || !input.trim()"><LoaderCircle v-if="phase === 'asking'" class="spin" :size="15"/><Send v-else :size="15"/>{{ phase === 'asking' ? '等待回复…' : '发送给 AI' }}</button>
      <button v-if="phase === 'asking'" class="button" type="button" @click="stop">停止等待</button>
      <button v-else class="button" type="button" :disabled="!input && !reply" @click="input = reply = requestError = ''">清空</button>
     </div>
    </form>
    <p v-if="requestError" class="ai-error" role="alert">{{ requestError }}</p>
    <section v-if="reply" class="ai-reply" aria-labelledby="ai-reply-title" aria-live="polite"><h3 id="ai-reply-title">AI 回复</h3><p>{{ reply }}</p></section>
   </section>
  </div>
 </div>
</template>

<style scoped>
.ai-layout{display:grid;grid-template-columns:minmax(275px,1fr) minmax(0,1.65fr);align-items:start;gap:18px}
.ai-panel{min-width:0;padding:22px}
.ai-panel h2{display:flex;align-items:center;gap:9px}
.ai-panel h2 svg{color:var(--teal-dark);flex-shrink:0}
.ai-intro{margin:10px 0 18px}
.ai-panel fieldset{border:0;padding:0;margin:0;min-width:0}
.ai-panel .field{gap:6px;margin-bottom:14px}
.ai-panel input,.ai-panel textarea{width:100%}
.ai-panel textarea{font:inherit;font-size:13px;line-height:1.7;resize:vertical;min-height:116px;padding:11px 12px;background:#fff;color:#31424e;border:1px solid #dfe7eb;border-radius:9px}
.ai-panel textarea:focus-visible{outline:3px solid #91d9d2;outline-offset:3px}
.ai-compose{margin-top:18px}
.ai-compose select{align-self:flex-start}
.ai-text-meta{display:flex;justify-content:space-between;gap:10px;margin-top:-6px}
.ai-destination,.ai-key-help{line-height:1.6;margin-top:10px;overflow-wrap:anywhere}
.ai-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:14px}
.ai-error,.ai-status{font-size:12px;margin-top:12px;overflow-wrap:anywhere}
.ai-error{color:#9a4b41}
.ai-status{color:var(--teal-dark)}
.ai-stop{margin-top:9px}
.ai-reply{border-top:1px solid var(--line);padding-top:16px;margin-top:18px}
.ai-reply p{margin-top:8px;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.8}
</style>
