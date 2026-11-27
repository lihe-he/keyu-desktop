import { once } from 'node:events'
import { createWriteStream, type WriteStream } from 'node:fs'
import { finished } from 'node:stream/promises'
import type { PlatformId, StudyInterval, Task } from '../../shared/contracts'
import { platformIds, terminalStatuses } from '../../shared/contracts'
import { stabilityTargetMs, type StabilityStatus } from '../../shared/stability'

const sampleIntervalMs = 10_000
const limitMs = stabilityTargetMs + 5 * 60 * 1000
type StopReason = 'user' | 'suspend' | 'quit' | 'limit'
export interface StabilitySnapshot {
 tasks: Task[]
 webContents: number
 processes: number
 workingSetKiB: number
}
interface Run {
 file: WriteStream
 start: number
 wallStart: number
 nextSample: number
 samples: number
 playbackMs: Record<PlatformId, number>
 ordinals: Map<string, number>
}

export class StabilityRecorder {
 private run?: Run
 private opening = false
 private closing?: Promise<void>
 private last: StabilityStatus = {phase:'idle', elapsedMs:0}

 constructor(private read: () => StabilitySnapshot, private changed: () => void,
  private mono = () => performance.now(), private wall = Date.now) {}

 get busy(): boolean { return this.opening || !!this.run || !!this.closing }
 status(): StabilityStatus { return this.run ? {phase:'recording', elapsedMs:this.elapsed(this.run)} : this.last }
 private elapsed(run: Run): number { return Math.max(0, Math.floor(this.mono() - run.start)) }

 async start(path: string, version: string, fixture: boolean, ready: () => boolean): Promise<void> {
  if (this.busy) throw new Error('已有一份稳定性记录正在处理。')
  this.opening = true
  let output: WriteStream | undefined
  let run: Run | undefined
  try {
   const file = output = createWriteStream(path, {flags:'wx', encoding:'utf8', mode:0o600})
   // Keep errors from the output file out of the task engine and the exported data.
   file.on('error', () => { if (run) this.fail(run) })
   await once(file, 'open', {signal:AbortSignal.timeout(5000)})
   if (!ready()) { file.destroy(); return }
   const wallStart = this.wall()
   run = {file, start:this.mono(), wallStart, nextSample:0, samples:0,
    playbackMs:{chaoxing:0, icourse:0, zhihuishu:0}, ordinals:new Map()}
   this.run = run
   if (!this.write(run,{kind:'header', schemaVersion:1, version, fixture, startedAt:new Date(wallStart).toISOString(), sampleIntervalMs, targetMs:stabilityTargetMs}) || !this.capture(run)) {
    throw new Error('无法保存稳定性记录，请检查保存位置。')
   }
   this.changed()
  } catch (error) {
   if (run) this.fail(run)
   else output?.destroy()
   if (error instanceof Error && (error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('这个文件已存在，请为新记录选择另一个文件名。')
   throw new Error('未能开始稳定性记录，请检查保存位置后重试。')
  } finally { this.opening = false }
 }

 tick(): void {
  const run = this.run
  if (!run) return
  const elapsed = this.elapsed(run)
  if (elapsed >= limitMs) void this.stop('limit')
  else if (elapsed >= run.nextSample) this.capture(run)
 }

 progress(interval: StudyInterval): void {
  const run = this.run
  if (run) run.playbackMs[interval.platform] += Math.max(0, interval.end - Math.max(interval.start, run.wallStart))
 }

 chapterEnded(task: Task): void {
  const run = this.run
  if (run) this.write(run,{kind:'chapter-ended', elapsedMs:this.elapsed(run), platform:task.platform,
   task:this.ordinal(run,task), chapter:task.chapterIndex+1, platformCompletion:task.platformCompletion})
 }

 stop(reason: StopReason): Promise<void> {
  if (this.closing) return this.closing
  const run = this.run
  if (!run || !this.capture(run)) return Promise.resolve()
  const elapsedMs = this.elapsed(run)
  if (!this.write(run,{kind:'end', elapsedMs, reason, samples:run.samples})) return Promise.resolve()
  this.run = undefined
  this.last = {phase:'finishing', elapsedMs}
  const flushed = finished(run.file, {cleanup:true, signal:AbortSignal.timeout(5000)})
  run.file.end()
  this.closing = flushed.then(() => { this.last = {phase:'saved', elapsedMs} })
   .catch(() => { run.file.destroy(); this.last = {phase:'failed', elapsedMs} })
   .finally(() => { this.closing = undefined; this.changed() })
  this.changed()
  return this.closing
 }

 private ordinal(run: Run, task: Task): number {
  let ordinal = run.ordinals.get(task.id)
  if (ordinal === undefined) { ordinal = run.ordinals.size + 1; run.ordinals.set(task.id,ordinal) }
  return ordinal
 }

 private capture(run: Run): boolean {
  try {
   const elapsedMs = this.elapsed(run), now = this.wall()
   const {tasks, webContents, processes, workingSetKiB} = this.read()
   const lanes = platformIds.map(platform => {
    const active = tasks.filter(t => t.platform === platform && t.status !== 'queued' && !terminalStatuses.includes(t.status))
    const task = active.length === 1 ? active[0] : undefined
    const observationAgeMs = task?.observedAt === undefined ? null : Math.round(now-task.observedAt)
    return {platform, occupied:active.length, status:task?.status??null, playbackState:task?.playbackState??null,
     task:task ? this.ordinal(run,task) : null, chapter:task ? task.chapterIndex+1 : null,
     mediaMs:task && observationAgeMs !== null ? Math.round(task.currentTime*1000) : null,
     observationAgeMs, observedPlaybackMs:Math.round(run.playbackMs[platform])}
   })
   if (!this.write(run,{kind:'sample', elapsedMs, webContents, processes, workingSetKiB, lanes})) return false
   run.samples++
   run.nextSample = elapsedMs + sampleIntervalMs
   return true
  } catch { this.fail(run); return false }
 }

 private write(run: Run, value: object): boolean {
  // A slow destination must not block usage or retain an unbounded write queue.
  if (run.file.destroyed || run.file.writableLength > 64 * 1024) { this.fail(run); return false }
  try { run.file.write(JSON.stringify(value)+'\n'); return true }
  catch { this.fail(run); return false }
 }

 private fail(run: Run): void {
  if (this.run === run) {
   this.run = undefined
   this.last = {phase:'failed', elapsedMs:this.elapsed(run)}
   this.changed()
  }
  run.file.destroy()
 }
}
