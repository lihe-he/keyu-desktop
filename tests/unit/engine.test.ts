import { describe,it,expect,beforeEach,vi } from 'vitest'
import { TaskEngine } from '../../src/main/core/engine'
import { ManualPlaybackRequired } from '../../src/main/core/playback'
import { MemoryRepository,FakeRuntime,makeAccount,makeCourse,makeChapters } from './helpers'
import { platformIds,type PlatformId,type Observation } from '../../src/shared/contracts'
let repo:MemoryRepository,runtime:FakeRuntime,engine:TaskEngine,now:number,mono:number
function add(p:PlatformId='chaoxing',suffix='1',count=2){const a=makeAccount(p,suffix),c=makeCourse(p,suffix);repo.saveAccount(a);repo.saveCourses([c]);return engine.add(c,makeChapters(c,count),[])}
async function observation(id:string,patch:Partial<Observation>={}){const task=repo.tasks().find(t=>t.id===id)!;now+=2500;mono+=2500;return {...await runtime.observe(task),...patch}}
beforeEach(()=>{now=100000;mono=100000;repo=new MemoryRepository();runtime=new FakeRuntime(()=>now,()=>mono);engine=new TaskEngine(repo,runtime,()=>{},()=>{},()=>now,undefined,()=>mono)})
describe('three independent platform queues',()=>{
 it('runs no more than one task per platform, with three total',async()=>{for(const p of platformIds){add(p,'1');add(p,'2')}await Promise.all(platformIds.map(p=>engine.start(p)));expect(repo.tasks().filter(t=>t.status==='running')).toHaveLength(3);expect(runtime.slots.size).toBe(3);expect(repo.tasks().filter(t=>t.status==='queued')).toHaveLength(3)})
 it('does not load queued pages before an explicit start',()=>{add();expect(runtime.opens).toHaveLength(0)})
 it('allows fresh source-page checks only for initial queue starts',async()=>{const task=add();await engine.start('chaoxing');expect(runtime.freshQueuedPages).toEqual([true]);await engine.pause(task.id);await engine.resume(task.id);expect(runtime.freshQueuedPages).toEqual([true,false])})
 it('starting a running queue cannot create a second page',async()=>{add();await Promise.all([engine.start('chaoxing'),engine.start('chaoxing')]);expect(runtime.opens).toHaveLength(1)})
 it('paused task retains its lane while another platform continues',async()=>{const a=add(),b=add('icourse');add('chaoxing','2');await engine.start('chaoxing');await engine.start('icourse');await engine.pause(a.id);await expect(engine.start('chaoxing')).rejects.toThrow('暂停');expect(repo.tasks().find(t=>t.id===b.id)?.status).toBe('running')})
 it('canceling a queued task does not close another running account',async()=>{const a=add();const b=add('chaoxing','2');await engine.start('chaoxing');await engine.cancel(b.id);expect(runtime.slots.get('chaoxing')?.id).toBe(a.id)})
 it('cancel current task starts the next queued account',async()=>{const a=add(),b=add('chaoxing','2');await engine.start('chaoxing');await engine.cancel(a.id);expect(repo.tasks().find(t=>t.id===b.id)?.status).toBe('running')})
 it('deleting an active account cancels all its courses before advancing to another account',async()=>{
  const a=add(),course={...repo.courses()[0],id:'second-course'};repo.saveCourses([course]);const own=engine.add(course,makeChapters(course),[]),other=add('chaoxing','2');await engine.start('chaoxing');await engine.cancelAccount(a.accountId);
  expect(repo.tasks().filter(t=>t.accountId===a.accountId).every(t=>t.status==='cancelled')).toBe(true);expect(runtime.opens.some(t=>t.id===own.id)).toBe(false);expect(runtime.slots.get('chaoxing')?.id).toBe(other.id)
 })
 it('deleting a queued account keeps the other account queue enabled',async()=>{
  const active=add('chaoxing','active',1),deleted=add('chaoxing','deleted'),next=add('chaoxing','next');await engine.start('chaoxing');await engine.cancelAccount(deleted.accountId);expect(runtime.slots.get('chaoxing')?.id).toBe(active.id);await engine.accept(await observation(active.id,{state:'ended',currentTime:10}));expect(runtime.slots.get('chaoxing')?.id).toBe(next.id)
 })
 it('deleting a paused account does not enable a manually stopped queue',async()=>{
  const paused=add(),other=add('chaoxing','other');await engine.start('chaoxing');await engine.pause(paused.id);await engine.cancelAccount(paused.accountId);expect(runtime.slots.size).toBe(0);expect(repo.tasks().find(t=>t.id===other.id)?.status).toBe('queued');await engine.start('chaoxing');expect(runtime.slots.get('chaoxing')?.id).toBe(other.id)
 })
 it('account removal during launch ignores stale results and advances after launch settles',async()=>{
  const a=add(),other=add('chaoxing','other');let release!:()=>void;runtime.openGate=new Promise(r=>release=r);const starting=engine.start('chaoxing');await engine.cancelAccount(a.accountId);repo.removeAccount(a.accountId);release();await starting;expect(runtime.slots.get('chaoxing')?.id).toBe(other.id);expect(repo.tasks()).toHaveLength(1)
 })
 it('reordering affects queued tasks within their own platform only',()=>{const a=add(),b=add('chaoxing','2');const c=add('icourse');engine.reorder(b.id,'up');expect(repo.tasks().filter(t=>t.platform==='chaoxing').map(t=>t.id)).toEqual([b.id,a.id]);expect(repo.tasks().find(t=>t.id===c.id)?.position).toBe(c.position)})
 it('rejects duplicate unfinished courses',()=>{const a=add();expect(()=>engine.add(repo.courses()[0],makeChapters(repo.courses()[0]),[])).toThrow('未结束')})
 it('rejects nonexistent selected chapters',()=>{const c=makeCourse();expect(()=>engine.add(c,makeChapters(c),['foreign'])).toThrow('变化')})
 it('rejects empty or fully completed chapter lists',()=>{const c=makeCourse();expect(()=>engine.add(c,[],[])).toThrow('章节');expect(()=>engine.add(c,makeChapters(c).map(c=>({...c,completion:'complete'})),[])).toThrow('没有')})
})
describe('truthful progression and recovery',()=>{
 it('never marks a task finished merely from a large currentTime',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{currentTime:10,duration:10,state:'playing'}));expect(repo.tasks()[0].chapterIndex).toBe(0);expect(repo.tasks()[0].status).toBe('running')})
 it('advances only on an ended observation',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{currentTime:10,state:'ended'}));expect(repo.tasks()[0].chapterIndex).toBe(1);expect(runtime.opens).toHaveLength(2)})
 it('keeps platform completion unknown after local playback ends',async()=>{const t=add('chaoxing','1',1);await engine.start('chaoxing');await engine.accept(await observation(t.id,{state:'ended',currentTime:10}));expect(repo.tasks()[0].status).toBe('finished');expect(repo.tasks()[0].platformCompletion).toBe('unknown')})
 it('requires all selected chapters to have confirmed platform completion',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{state:'ended',currentTime:10,completion:'complete'}));await engine.accept(await observation(t.id,{state:'ended',currentTime:10,completion:'unknown'}));expect(repo.tasks()[0].platformCompletion).toBe('unknown')})
 it('records platform completion when every chapter is confirmed',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{state:'ended',currentTime:10,completion:'complete'}));await engine.accept(await observation(t.id,{state:'ended',currentTime:10,completion:'complete'}));expect(repo.tasks()[0].platformCompletion).toBe('complete')})
 it('pauses before a locked next chapter',async()=>{const t=add();t.chapters[1].locked=true;repo.saveTask(t);await engine.start('chaoxing');await engine.accept(await observation(t.id,{state:'ended',currentTime:10}));expect(repo.tasks()[0].status).toBe('attention');expect(repo.tasks()[0].reason).toContain('解锁')})
 it('pauses for a manual assessment instead of submitting or skipping',async()=>{const t=add();t.chapters[0].kind='manual';repo.saveTask(t);await engine.start('chaoxing');expect(repo.tasks()[0].status).toBe('attention');expect(runtime.opens).toHaveLength(0)})
 it('captcha affects only the associated task',async()=>{const t=add();add('icourse');await engine.start('chaoxing');await engine.start('icourse');await engine.accept(await observation(t.id,{issue:'平台出现验证码'}));expect(repo.tasks().find(x=>x.id===t.id)?.status).toBe('attention');expect(repo.tasks().find(t=>t.platform==='icourse')?.status).toBe('running')})
 it('revalidates when resuming rather than seeking to persisted time',async()=>{const t=add();await engine.start('chaoxing');await engine.pause(t.id);await engine.resume(t.id);expect(runtime.opens).toHaveLength(2);expect(repo.tasks()[0].generation).toBeGreaterThan(2)})
 it('startup converts running to recoverable without autoplay',async()=>{const t=add();t.status='running';repo.saveTask(t);engine.restore();expect(repo.tasks()[0].status).toBe('recoverable');expect(runtime.opens).toHaveLength(0)})
 it('sleep closes all running pages and requires confirmation',async()=>{for(const p of platformIds){add(p);await engine.start(p)}await engine.interrupt('sleep');expect(runtime.slots.size).toBe(0);expect(repo.tasks().filter(t=>t.status==='recoverable')).toHaveLength(3)})
 it('three consecutive read failures trigger bounded attention',async()=>{add();await engine.start('chaoxing');runtime.fail=true;await engine.tick();await engine.tick();expect(repo.tasks()[0].status).toBe('running');await engine.tick();expect(repo.tasks()[0].status).toBe('attention');expect(runtime.paused).toHaveLength(1)})
 it('successful observation resets the transient failure count',async()=>{add();await engine.start('chaoxing');runtime.fail=true;await engine.tick();await engine.tick();runtime.fail=false;now+=2500;await engine.tick();runtime.fail=true;await engine.tick();expect(repo.tasks()[0].status).toBe('running')})
 it('persistent stopped playback becomes attention after grace period',async()=>{const t=add();await engine.start('chaoxing');now+=15000;mono+=15000;await engine.accept(await observation(t.id,{state:'paused'}));now+=15000;mono+=15000;await engine.accept(await observation(t.id,{state:'paused'}));expect(repo.tasks()[0].status).toBe('attention')})
})
describe('race prevention and observed-time accounting',()=>{
 it('ignores a late ended event after cancellation',async()=>{const t=add();await engine.start('chaoxing');const stale=await observation(t.id,{state:'ended',currentTime:10});await engine.cancel(t.id);await engine.accept(stale);expect(repo.tasks()[0].status).toBe('cancelled');expect(repo.tasks()[0].chapterIndex).toBe(0)})
 it('ignores old generation after resume',async()=>{const t=add();await engine.start('chaoxing');const old=await observation(t.id,{state:'ended',currentTime:10});await engine.pause(t.id);await engine.resume(t.id);await engine.accept(old);expect(repo.tasks()[0].chapterIndex).toBe(0)})
 it.each(['accountId','chapterId','taskId'] as const)('ignores mismatched %s',async key=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{[key]:'wrong',state:'ended',currentTime:10}));expect(repo.tasks()[0].chapterIndex).toBe(0)})
 it('rejects stale and future observations',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{state:'ended',currentTime:10,observedMonotonicAt:mono-60000}));await engine.accept(await observation(t.id,{state:'ended',currentTime:10,observedMonotonicAt:mono+60000}));expect(repo.tasks()[0].chapterIndex).toBe(0)})
 it('does not double count duplicate observations',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{currentTime:1}));const o=await observation(t.id,{currentTime:3.5});await engine.accept(o);await engine.accept(o);expect(repo.i).toHaveLength(1);expect(repo.i[0].end-repo.i[0].start).toBe(2500)})
 it('does not count seeking, stalled media, or sleep gaps as learning',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{currentTime:1}));await engine.accept(await observation(t.id,{currentTime:99}));await engine.accept(await observation(t.id,{currentTime:99}));now+=60000;mono+=60000;await engine.accept(await observation(t.id,{currentTime:100}));expect(repo.i).toHaveLength(0)})
 it('accepts a paused observation after the wall clock moves backward',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{currentTime:1}));now-=60000;await engine.accept(await observation(t.id,{state:'paused',currentTime:2}));expect(repo.tasks()[0].playbackState).toBe('paused');expect(repo.tasks()[0].status).toBe('running');expect(repo.i).toHaveLength(0)})
 it('advances after a wall-clock rollback without misdating study intervals',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{currentTime:7.5}));now-=60000;await engine.accept(await observation(t.id,{state:'ended',currentTime:10,duration:10}));expect(repo.tasks()[0].chapterIndex).toBe(1);expect(repo.i).toHaveLength(0);await engine.accept(await observation(t.id,{currentTime:1}));await engine.accept(await observation(t.id,{currentTime:3.5}));expect(repo.i).toHaveLength(1);expect(repo.i[0].end-repo.i[0].start).toBe(2500)})
 it('pausing during an in-flight open cannot restart playback',async()=>{const t=add();let release!:()=>void;runtime.openGate=new Promise(r=>release=r);const starting=engine.start('chaoxing');await engine.pause(t.id);release();await starting;expect(repo.tasks()[0].status).toBe('paused');expect(runtime.slots.size).toBe(0)})
 it('cancelling during launch starts the next queued task after the old launch settles',async()=>{const t=add();const second=add('chaoxing','second');let release!:()=>void;runtime.openGate=new Promise(r=>release=r);const starting=engine.start('chaoxing');await engine.cancel(t.id);runtime.openGate=null;release();await starting;expect(repo.tasks().find(x=>x.id===t.id)?.status).toBe('cancelled');expect(repo.tasks().find(x=>x.id===second.id)?.status).toBe('running')})
 it.each([{duration:0,currentTime:0},{duration:100,currentTime:10}])('does not advance on inconsistent ended state',async times=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{state:'ended',...times}));expect(repo.tasks()[0].status).toBe('attention');expect(repo.tasks()[0].chapterIndex).toBe(0)})
 it('invalid numeric observation pauses instead of corrupting state',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{currentTime:NaN}));expect(repo.tasks()[0].status).toBe('attention')})
})

describe('attention transition ordering',()=>{
 it.each(['read failures','player issue'] as const)('waits for the old player to pause before resuming after %s',async trigger=>{
  const task=add();await engine.start(task.platform)
  const actions:string[]=[]
  let pauseStarted!:()=>void,finishPause!:()=>void
  const pausing=new Promise<void>(resolve=>{pauseStarted=resolve})
  const paused=new Promise<void>(resolve=>{finishPause=resolve})
  vi.spyOn(runtime,'pause').mockImplementationOnce(async()=>{pauseStarted();await paused;actions.push('pause')})
  const play=vi.spyOn(runtime,'play').mockImplementation(async()=>{actions.push('play')})
  let checking:Promise<void>
  if(trigger==='read failures'){
   runtime.fail=true;await engine.tick();await engine.tick();checking=engine.tick()
  }else checking=engine.accept(await observation(task.id,{issue:'平台要求人工确认'}))
  await pausing;runtime.fail=false
  expect(repo.tasks()[0].status).toBe('attention')
  try{
   await expect(engine.resume(task.id)).rejects.toThrow('切换任务')
   await expect(engine.manualPlay(task.id)).rejects.toThrow('当前无法')
   expect(play).not.toHaveBeenCalled()
  }finally{finishPause();await checking}
  await engine.resume(task.id)
  expect(actions).toEqual(['pause','play']);expect(repo.tasks()[0].status).toBe('running')
 })
 it.each(['read failures','player issue','launch failure'] as const)('advances a cancelled task only after its pending pause settles: %s',async trigger=>{
  const task=add(),queued=add('chaoxing','queued')
  let pauseStarted!:()=>void,finishPause!:()=>void
  const pausing=new Promise<void>(resolve=>{pauseStarted=resolve})
  const paused=new Promise<void>(resolve=>{finishPause=resolve})
  vi.spyOn(runtime,'pause').mockImplementationOnce(async()=>{pauseStarted();await paused})
  let checking:Promise<void>
  if(trigger==='launch failure'){
   vi.spyOn(runtime,'play').mockRejectedValueOnce(new Error('播放器未能启动'))
   checking=engine.start(task.platform)
  }else{
   await engine.start(task.platform)
   if(trigger==='read failures'){
    runtime.fail=true;await engine.tick();await engine.tick();checking=engine.tick()
   }else checking=engine.accept(await observation(task.id,{issue:'平台要求人工确认'}))
  }
  await pausing;runtime.fail=false
  try{
   await engine.cancel(task.id)
   expect(repo.tasks().find(t=>t.id===queued.id)?.status).toBe('queued')
   expect(runtime.opens.map(t=>t.id)).toEqual([task.id])
  }finally{finishPause();await checking}
  expect(repo.tasks().map(t=>t.status)).toEqual(['cancelled','running'])
  expect(runtime.slots.get(task.platform)?.id).toBe(queued.id)
  await engine.pause(queued.id);await engine.resume(queued.id)
  expect(repo.tasks().find(t=>t.id===queued.id)?.status).toBe('running')
 })
 it.each(['player issue','launch failure'] as const)('releases a failed pause without interrupting another platform: %s',async trigger=>{
  const task=add(),other=add('icourse')
  let pauseStarted!:()=>void,failPause!:(error:Error)=>void
  const pausing=new Promise<void>(resolve=>{pauseStarted=resolve})
  const paused=new Promise<void>((_resolve,reject)=>{failPause=reject})
  vi.spyOn(runtime,'pause').mockImplementationOnce(async()=>{pauseStarted();await paused})
  let checking:Promise<void>
  if(trigger==='launch failure'){
   vi.spyOn(runtime,'play').mockRejectedValueOnce(new Error('播放器未能启动'))
   checking=engine.start(task.platform)
  }else{
   await engine.start(task.platform)
   checking=engine.accept(await observation(task.id,{issue:'平台要求人工确认'}))
  }
  await pausing
  try{
   await engine.start(other.platform)
   now+=2500;mono+=2500;runtime.time=2.5;await engine.tick()
   expect(repo.tasks().find(t=>t.id===other.id)).toMatchObject({status:'running',currentTime:2.5})
   await expect(engine.resume(task.id)).rejects.toThrow('切换任务')
  }finally{failPause(new Error('暂停脚本执行失败'));await checking}
  expect(repo.tasks().find(t=>t.id===task.id)?.status).toBe('attention')
  expect(runtime.closed).toEqual([task.id]);expect(runtime.slots.get(other.platform)?.id).toBe(other.id)
  await engine.resume(task.id)
  expect(repo.tasks().every(t=>t.status==='running')).toBe(true)
 })
})

describe('conservative real-playback checks',()=>{
 it('does not continue a pre-ended player at resume',async()=>{add();runtime.state='ended';await engine.start('chaoxing');expect(repo.tasks()[0].status).toBe('attention');expect(repo.tasks()[0].chapterIndex).toBe(0)})
 it('detects a stalled clock even if a player still reports playing',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{currentTime:1}));await engine.accept(await observation(t.id,{currentTime:1}));now+=21000;mono+=21000;await engine.accept(await observation(t.id,{currentTime:1}));expect(repo.tasks()[0].status).toBe('attention');expect(repo.i).toHaveLength(0)})
})

describe('handoff to the native player',()=>{
 async function prepare(){
  const task=add(),pausing=vi.spyOn(runtime,'pause')
  vi.spyOn(runtime,'play').mockRejectedValueOnce(new ManualPlaybackRequired())
  await engine.start(task.platform)
  expect(repo.tasks()[0].status).toBe('attention');expect(pausing).toHaveBeenCalledWith(expect.objectContaining({id:task.id}),true)
  return task
 }
 it('offers no handoff for an ordinary media failure',async()=>{
  const task=add(),pausing=vi.spyOn(runtime,'pause')
  vi.spyOn(runtime,'play').mockRejectedValueOnce(new Error('media source unavailable'))
  await engine.start(task.platform)
  expect(repo.tasks()[0].reason).toBe('media source unavailable');expect(pausing).toHaveBeenCalledWith(expect.objectContaining({id:task.id}),false)
  await expect(engine.manualPlay(task.id)).rejects.toThrow('没有可用')
 })
 it('reserves the lane until confirmed playback and continues without reopening',async()=>{
  const task=await prepare(),queued=add('chaoxing','queued')
  let report!:(obs:Observation)=>void
  vi.spyOn(runtime,'waitForManualPlay').mockReturnValue(new Promise(resolve=>{report=resolve}))
  const manual=engine.manualPlay(task.id)
  await expect(engine.resume(task.id)).rejects.toThrow('手动播放')
  await expect(engine.manualPlay(task.id)).rejects.toThrow('当前无法')
  await engine.tick()
  expect(repo.tasks().map(t=>t.status)).toEqual(['attention','queued'])
  report(await observation(task.id,{currentTime:1.2}));await manual
  expect(repo.tasks().find(t=>t.id===task.id)).toMatchObject({status:'running',playbackState:'playing',currentTime:1.2,chapterIndex:0})
  expect(repo.tasks().find(t=>t.id===queued.id)?.status).toBe('queued');expect(runtime.opens).toHaveLength(1);expect(repo.i).toHaveLength(0)
 })
 it.each<Partial<Observation>>([{taskId:'other'},{accountId:'other'},{chapterId:'other'},{generation:0},{observedAt:NaN},{observedMonotonicAt:NaN},{state:'paused'},{state:'ended'},{issue:'登录已过期'},{currentTime:NaN}])('rejects an observation that cannot resume the reserved task: %o',async patch=>{
  const task=await prepare()
  vi.spyOn(runtime,'waitForManualPlay').mockResolvedValue(await observation(task.id,patch))
  await expect(engine.manualPlay(task.id)).rejects.toThrow('未能确认')
  expect(repo.tasks()[0]).toMatchObject({status:'attention',chapterIndex:0});expect(runtime.paused).toHaveLength(2)
 })
 it('keeps an expired attempt paused in its lane',async()=>{
  const task=await prepare();add('chaoxing','queued')
  vi.spyOn(runtime,'waitForManualPlay').mockRejectedValueOnce(new Error('未检测到原页播放'))
  await expect(engine.manualPlay(task.id)).rejects.toThrow('未检测到')
  expect(repo.tasks().map(t=>t.status)).toEqual(['attention','queued']);expect(runtime.opens).toHaveLength(1)
 })
 it.each(['pause-all','sleep','cancel'] as const)('discards a late player result after %s',async action=>{
  const task=await prepare(),next=add('chaoxing','next')
  let report!:(obs:Observation)=>void
  vi.spyOn(runtime,'waitForManualPlay').mockReturnValue(new Promise(resolve=>{report=resolve}))
  const manual=engine.manualPlay(task.id),result=await observation(task.id,{currentTime:1})
  if(action==='pause-all')await engine.pausePlatform(task.platform)
  else if(action==='sleep')await engine.interrupt('sleep')
  else await engine.cancel(task.id)
  report(result);await manual
  expect(repo.tasks().map(t=>t.status)).toEqual(action==='cancel'?['cancelled','running']:[action==='sleep'?'recoverable':'paused','queued'])
  expect(runtime.slots.get(task.platform)?.id).toBe(action==='cancel'?next.id:undefined)
 })
})

describe('observable player state in snapshots',()=>{
 it('does not claim playing while the page is still opening',async()=>{const t=add();let release!:()=>void;runtime.openGate=new Promise(r=>release=r);const starting=engine.start('chaoxing');expect(repo.tasks()[0].playbackState).toBe('unknown');expect(repo.tasks()[0].observedAt).toBeUndefined();release();await starting;await engine.accept(await observation(t.id,{state:'buffering'}));expect(repo.tasks()[0].playbackState).toBe('buffering');expect(repo.tasks()[0].observedAt).toBe(now)})
 it('does not leave playing status after pause, sleep, or attention',async()=>{const t=add();await engine.start('chaoxing');await engine.accept(await observation(t.id,{state:'playing',currentTime:1}));expect(repo.tasks()[0].playbackState).toBe('playing');await engine.pause(t.id);expect(repo.tasks()[0].playbackState).toBe('paused');await engine.resume(t.id);expect(repo.tasks()[0].playbackState).toBe('unknown');await engine.accept(await observation(t.id,{issue:'verification required'}));expect(repo.tasks()[0].playbackState).toBe('unknown');await engine.resume(t.id);await engine.interrupt('sleep');expect(repo.tasks()[0].playbackState).toBe('unknown')})
 it('preserves ended separately from unknown platform completion',async()=>{const t=add('chaoxing','1',1);await engine.start('chaoxing');await engine.accept(await observation(t.id,{state:'ended',currentTime:10}));expect(repo.tasks()[0].playbackState).toBe('ended');expect(repo.tasks()[0].platformCompletion).toBe('unknown')})
})
