<script setup lang="ts">
import { computed, ref } from 'vue'
import { Copy } from 'lucide-vue-next'
import type { PageCheckFinding, PageCheckLayout, PageCheckReport, PageCheckStatus } from '../../../shared/page-check'
import { platformOf } from '../../../shared/platforms'
import Modal from './Modal.vue'

const props = defineProps<{ report?: PageCheckReport; error?: string }>()
const emit = defineEmits<{ close: [] }>()
const output = ref<HTMLTextAreaElement>(), copyStatus = ref('')
const statusLabels: Record<PageCheckStatus, string> = {
 read: '已读取当前页面', loading: '页面仍在加载，请稍后重试。', changed: '检查期间页面发生变化，请重新检查。',
 unsupported: '当前页面不在平台的允许范围。', 'frame-limit': '平台子页面过多，未能完整检查。',
 unreadable: '未能读取当前页面，请确认原页是否加载完成。', incomplete: '有嵌套页面未能读取，请等原页加载后重试。'
}
const layoutLabels: Record<PageCheckLayout, string> = {
 'chaoxing-space': '学习通个人空间', 'chaoxing-v24-directory': '学习通 v24 课程目录',
 'chaoxing-course': '学习通课程页', 'chaoxing-lesson-frame': '学习通章节内容页',
 directory: '课程列表', chapters: '章节控件', player: '可见视频'
}
const findingLabels: Record<PageCheckFinding, string> = {
 login: '检测到登录界面，请在平台原页登录。', verification: '检测到验证提示，请在平台原页处理。',
 'multiple-videos': '检测到多个可见视频，无法确认当前播放器。', 'player-error': '播放器报告错误。',
 'page-prompt': '检测到平台提示或章节状态不明确，请核对原页。',
 'chapter-address': '找到了章节控件，但地址、来源或课程标识不符合读取条件。',
 'no-chapters': '已进入课程页，但未找到可识别的章节。',
 'no-known-structure': '未找到可识别的课程、章节或视频。'
}

const text = computed(() => {
 const report = props.report
 if (!report) return ''
 const result = report.result
 const lines = [
  `课屿 ${report.version} · ${platformOf(report.platform).name} 页面检查`,
  `环境：${report.fixture ? '自动化夹具' : '平台原页'}`,
  `页面：${report.mode === 'task' ? '任务页' : '浏览页'} · ${report.courseBound ? '已关联课程' : '未关联课程'}${!report.courseBound && report.mode === 'browse' ? ` · 当前页面对应已读取课程 ${report.matchingCourses} 门` : ''}`,
  `结果：${statusLabels[result.status]}`
 ]
 if (result.frames) lines.push(`平台页面：${result.frames.eligible} 个，未检查的其他框架：${result.frames.ignored} 个`)
 if (result.status === 'read') lines.push(
  `识别到：${result.layouts.map(layout => layoutLabels[layout]).join('、') || '未知布局'}`,
  `课程 ${result.courses} · 章节候选 ${result.chapterCandidates} · ${result.courseChecked ? `课程归属已核验可读取章节 ${result.usableChapters}` : `地址/来源可用候选 ${result.usableChapters}（课程归属未核验）`} · 可见视频 ${result.visibleVideos}`,
  ...(result.chapterCandidates ? [`章节地址拒绝 ${result.chapterAddress.rejectedChapterUrls} · 来源框架拒绝 ${result.chapterAddress.rejectedFrameUrls} · 课程标识拒绝 ${result.chapterAddress.rejectedCourseUrls} · 无目标 ${result.chapterAddress.noTarget}`] : []),
  ...(report.platform === 'chaoxing' ? [`目录线索：章节导航 ${result.chapterStructure.navigation ? '存在' : '未见'} · data-url ${result.chapterStructure.navigationHasDataUrl ? '存在' : '未见'} · 章节 iframe ${result.chapterStructure.iframes}（含 src 属性 ${result.chapterStructure.iframesWithSrc}）`] : []),
  ...(result.finding ? [findingLabels[result.finding]] : [])
 )
 return lines.join('\n')
})

async function copy(): Promise<void> {
 try { await navigator.clipboard.writeText(text.value); copyStatus.value = '已复制检查结果。' }
 catch { output.value?.focus(); output.value?.select(); copyStatus.value = '已选中结果，按 Ctrl+C 复制。' }
}
</script>

<template>
 <Modal title="当前页面检查" wide @close="emit('close')">
  <p v-if="error" role="alert">{{ error }}</p>
  <template v-else-if="report">
   <p>这份结果只包含页面类型、计数和状态。课程出错时，可以随反馈一并发送。</p>
   <textarea ref="output" :value="text" aria-label="脱敏页面检查结果" class="page-check-output" readonly rows="9"/>
   <p v-if="copyStatus" class="muted" role="status">{{ copyStatus }}</p>
  </template>
  <div class="modal-actions">
   <button class="button" type="button" @click="emit('close')">关闭</button>
   <button v-if="report" class="button primary" type="button" @click="copy"><Copy :size="15"/>复制结果</button>
  </div>
 </Modal>
</template>

<style scoped>
.page-check-output{display:block;width:100%;padding:12px;border:1px solid var(--line);border-radius:8px;background:#f7f9fb;color:#405562;font:inherit;font-size:12px;line-height:1.8;resize:vertical}
.page-check-output:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
</style>
