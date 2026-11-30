import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StabilityRecorder, type StabilitySnapshot } from '../../src/main/core/stability'
import { TaskEngine } from '../../src/main/core/engine'
import { stabilityTargetMs } from '../../src/shared/stability'
import { commandSchema } from '../../src/shared/validation'
import { FakeRuntime, makeChapters, makeCourse, MemoryRepository } from './helpers'

describe('stability observations', () => {
 let root: string, path: string, now: number, mono: number, stats: StabilitySnapshot, record: StabilityRecorder
 const ready = () => true
 function advance(ms: number) { mono += ms; now += ms }
 async function lines() { return (await readFile(path,'utf8')).trim().split('\n').map(line=>JSON.parse(line)) }
 beforeEach(async()=>{
  root=await mkdtemp(join(tmpdir(),'keyu-stability-'));path=join(root,'report.jsonl')
  now=Date.UTC(2026,10,27);mono=0
  stats={tasks:[],webContents:1,processes:3,workingSetKiB:325000}
  record=new StabilityRecorder(()=>stats,()=>{},()=>mono,()=>now)
 })
 afterEach(async()=>{
  await record.stop('user')
  await unlink(path).catch(error=>{if(error.code!=='ENOENT')throw error})
  await rmdir(root)
 })

 it('records engine-confirmed progress and all chapter endings without exposing local identifiers',async()=>{
  const repo=new MemoryRepository(),runtime=new FakeRuntime(()=>now,()=>mono)
  const course={...makeCourse(),title:'private course name'}
  const engine=new TaskEngine(repo,runtime,()=>{stats.tasks=repo.tasks()},()=>{},()=>now,record,()=>mono)
  const task=engine.add(course,makeChapters(course),[])
  await engine.start(course.platform)
  runtime.time=2;await engine.tick();advance(350)
  await record.start(path,'0.1.6',true,ready)
  advance(2000);runtime.time=4;await engine.tick()
  advance(2000);runtime.time=6;await engine.tick()
  advance(2000)
  const ended = {...await runtime.observe(repo.tasks()[0]), state:'ended' as const, currentTime:10}
  runtime.time=0
  await engine.accept(ended)
  // After the next chapter has opened, skip the page clock forward: this is not measured progress.
  advance(4000);await engine.tick();advance(1000);runtime.time=8;await engine.tick()
  record.tick()
  await record.stop('user')
  const rows=await lines()
  expect(rows[0]).toMatchObject({kind:'header',version:'0.1.6',fixture:true,targetMs:7200000})
  expect(rows.filter(r=>r.kind==='chapter-ended')).toEqual([{kind:'chapter-ended',elapsedMs:6000,platform:'chaoxing',task:1,chapter:1,platformCompletion:'unknown'}])
  const samples=rows.filter(r=>r.kind==='sample')
  expect(samples[0].lanes[0]).toMatchObject({status:'running',chapter:1,mediaMs:2000,observedPlaybackMs:0})
  expect(samples.at(-1).lanes[0]).toMatchObject({status:'running',chapter:2,mediaMs:8000,observedPlaybackMs:4000})
  expect(samples.at(-1)).toMatchObject({webContents:1,processes:3,workingSetKiB:325000})
  expect(rows.at(-1)).toMatchObject({kind:'end',reason:'user',samples:samples.length})
  expect(JSON.stringify(rows)).not.toContain(task.id)
  expect(JSON.stringify(rows)).not.toContain(course.accountId)
  expect(JSON.stringify(rows)).not.toContain('private course name')
  expect(JSON.stringify(rows)).not.toContain('https://')
 })

 it('preserves existing files and rejects a save path supplied via IPC',async()=>{
  expect(commandSchema.safeParse({type:'stability.start',path}).success).toBe(false)
  await writeFile(path,'unrelated artifact')
  await expect(record.start(path,'0.1.6',false,ready)).rejects.toThrow('已存在')
  expect(await readFile(path,'utf8')).toBe('unrelated artifact')
  expect(record.status()).toMatchObject({phase:'idle'})
 })

 it('writes a suspend footer and never includes time after the interruption',async()=>{
  await record.start(path,'0.1.6',false,ready)
  advance(12_000);await record.stop('suspend');advance(3_600_000);record.tick()
  expect(record.status()).toEqual({phase:'saved',elapsedMs:12_000})
  expect((await lines()).at(-1)).toMatchObject({kind:'end',reason:'suspend',elapsedMs:12_000})
 })

 it('ends at the time limit even if the wall clock moves backward',async()=>{
  await record.start(path,'0.1.6',false,ready)
  mono=stabilityTargetMs+300_000;now-=1000;record.tick();await record.stop('user')
  expect((await lines()).at(-1)).toMatchObject({kind:'end',reason:'limit',elapsedMs:mono})
 })
})
