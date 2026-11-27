<script setup lang="ts">
import { computed } from 'vue'
import { Activity } from 'lucide-vue-next'
import { stabilityTargetMs } from '../../../shared/stability'
import { useAppStore } from '../store'

const store = useAppStore()
const record = computed(() => store.data?.stability)
const phase = computed(() => record.value?.phase ?? 'idle')
const targetReached = computed(() => (record.value?.elapsedMs ?? 0) >= stabilityTargetMs)
const time = computed(() => {
 const sec = Math.floor((record.value?.elapsedMs ?? 0) / 1000)
 return [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60].map(n => String(n).padStart(2, '0')).join(':')
})
</script>

<template>
 <section class="panel settings-panel" aria-label="稳定性记录">
  <div class="setting-row">
   <span class="setting-icon blue"><Activity :size="22"/></span>
   <div class="grow">
    <h3>稳定性记录</h3>
    <p>用于课程实测。保存各平台的播放状态、章节结束和应用资源用量到你选的文件。记录不包含账号、课程名称或网页地址。</p>
    <p v-if="phase==='recording'"><strong>{{ time }}</strong> · {{ targetReached ? '已记录两小时，可核对并停止记录' : '正在记录' }}</p>
    <p v-else-if="phase==='finishing'" role="status">正在保存记录…</p>
    <p v-else-if="phase==='saved'" role="status">记录已保存 · {{ time }}</p>
    <p v-else-if="phase==='failed'" role="alert">记录未能完整写入，请检查保存位置。已写入的内容会保留。</p>
   </div>
   <button v-if="phase==='recording'" type="button" class="button compact" :disabled="!!store.busy" @click="store.run({type:'stability.stop'})">停止记录</button>
   <button v-else type="button" class="button compact" :disabled="!!store.busy || phase==='finishing'" @click="store.run({type:'stability.start'})">开始记录</button>
  </div>
 </section>
</template>
