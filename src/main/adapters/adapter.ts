import { z } from 'zod'
import type { WebContents, WebFrameMain } from 'electron'
import type { Account, Course, Chapter, PlatformId, Observation, Task } from '../../shared/contracts'
import type { PageCheckFrames, PageCheckResult, PageCheckStatus } from '../../shared/page-check'
import type { PageProbe, ProbeOperation } from './types'
import { recipes } from './recipes'
import { probeDocument } from './probe'
import { summarizePage, videoCount } from './page-check'
import { chapterIdentityUrl, fingerprint, isAllowedUrl, isPersistableCourseUrl, courseIdentityUrl, isDirectoryCourse } from '../core/security'
import { ManualPlaybackRequired } from '../core/playback'
const targetSchema=z.object({selector:z.string().max(120),text:z.string().max(180),index:z.number().int().min(0).max(1000),frameUrl:z.string().max(8192)})
const item=z.object({title:z.string().min(1).max(180),url:z.string().max(8192),completion:z.enum(['complete','incomplete','unknown']),locked:z.boolean(),kind:z.enum(['video','manual','unknown']),target:targetSchema.optional()})
function chapterMatchesCourse(platform:PlatformId,courseUrl:string,candidateUrl:string):boolean {
 if(platform!=='chaoxing')return true
 try {
  const course=new URL(courseUrl),candidate=new URL(candidateUrl)
  const v24=isDirectoryCourse(platform,courseUrl)
  const keys=v24?['courseid','clazzid']:['courseid','clazzid','cpi']
  for(const key of keys){
   const expected=[...course.searchParams.entries()].filter(([name])=>name.toLowerCase()===key).map(([,value])=>value)
   const actual=[...candidate.searchParams.entries()].filter(([name])=>name.toLowerCase()===key).map(([,value])=>value)
   if(expected.length>1||actual.length>1||(expected.length===1&&(actual.length!==1||expected[0]!==actual[0])))return false
  }
  if(v24){
   const expected=[...course.searchParams.entries()].filter(([name])=>name.toLowerCase()==='cpi').map(([,value])=>value)
   const actual=[...candidate.searchParams.entries()].filter(([name])=>name.toLowerCase()==='cpi').map(([,value])=>value)
   if(actual.length>1||(actual.length===1&&(expected.length!==1||actual[0]!==expected[0])))return false
  }
  return true
 }catch{return false}
}
const schema=z.object({activeChapter:z.string().max(180).nullable(),activeTarget:targetSchema.nullable().optional(),url:z.string().max(8192),title:z.string().max(180),login:z.enum(['unknown','logged-in','logged-out','attention']),issue:z.string().max(300).nullable(),courses:z.array(item).max(300),chapters:z.array(item).max(500),chapterStructure:z.object({navigation:z.boolean(),navigationHasDataUrl:z.boolean(),iframes:z.number().int().min(0).max(1000),iframesWithSrc:z.number().int().min(0).max(1000)}).optional(),completion:z.enum(['complete','incomplete','unknown']),visibleVideos:z.number().int().min(0).max(1000).optional(),media:z.object({state:z.enum(['playing','paused','ended','buffering']),currentTime:z.number().min(0),duration:z.number().min(0),error:z.boolean()}).nullable()})
 .refine(probe=>probe.visibleVideos===undefined||(probe.visibleVideos===1)===Boolean(probe.media))
const frameLimit=20
const playResultSchema=schema.and(z.object({manualPlaybackRequired:z.literal(true).optional()}))
const readMessages={changed:'课程页面在读取期间已变化，请重新核对后重试。',unsupported:'当前页面不是已允许的平台页面。', 'frame-limit':'平台页面框架过多，无法完整核对。',unreadable:'无法读取课程页面，页面结构可能已变化。',incomplete:'未能完整读取平台嵌套页面，请等待页面加载完成后重新核对。'}
class FrameReadError extends Error {
 constructor(readonly status: keyof typeof readMessages & PageCheckStatus, readonly frames: PageCheckFrames|null) { super(readMessages[status]) }
}
export interface PlaybackFrame { frame: WebFrameMain; url: string }
interface ReadFrame extends PlaybackFrame { probe: PageProbe }
export class PageActionTimeoutError extends Error {
 constructor(readonly operation:'click'|'play') { super('平台页面响应超时，请重新打开页面后重试。') }
}
export async function within<T>(promise: Promise<T>, ms=7000, operation?:ProbeOperation): Promise<T> { let timer:ReturnType<typeof setTimeout>;return Promise.race([promise,new Promise<T>((_,reject)=>{timer=setTimeout(()=>reject(operation==='click'||operation==='play'?new PageActionTimeoutError(operation):new Error('页面响应超时，请检查网络或人工刷新。')),ms)})]).finally(()=>clearTimeout(timer)) }
export class PlatformAdapter {
 constructor(readonly platform: PlatformId) {}
 private frameSet(contents: WebContents) {
  const all=contents.mainFrame.framesInSubtree.filter(frame=>!frame.detached)
  const allowed=all.filter(frame=>isAllowedUrl(this.platform,frame.url))
  return {allowed,counts:{eligible:allowed.length,ignored:all.length-allowed.length}}
 }
 private execute(contents: WebContents, frame: WebFrameMain, operation: ProbeOperation, target?: Chapter['target'], url?: string) {
  const code='('+probeDocument.toString()+')('+JSON.stringify(recipes[this.platform])+','+JSON.stringify(operation)+','+JSON.stringify(target??null)+','+(url===undefined?'undefined':JSON.stringify(url))+')'
  return frame===contents.mainFrame?within(contents.executeJavaScriptInIsolatedWorld(1001,[{code}]),7000,operation):within(frame.executeJavaScript(code),7000,operation)
 }
 private async withReadFrames<T>(contents: WebContents, use: (frames:ReadFrame[], counts:PageCheckFrames, assertStable:()=>void)=>T|Promise<T>): Promise<T> {
  if(contents.isDestroyed())throw new Error('学习页面已关闭。')
  const {allowed,counts}=this.frameSet(contents)
  const frames=allowed.map(frame=>({frame,url:frame.url}))
  if(!frames.length)throw new FrameReadError('unsupported',counts)
  if(frames.length>frameLimit)throw new FrameReadError('frame-limit',counts)
  let changed=false
  const invalidate=()=>{changed=true}
  const assertStable=()=>{
   if(changed||contents.isDestroyed()||frames.some(({frame,url})=>frame.detached||frame.url!==url))throw new FrameReadError('changed',null)
   const current=this.frameSet(contents).allowed
   if(current.length!==allowed.length||current.some(frame=>!allowed.includes(frame)))throw new FrameReadError('changed',null)
  }
  // Reloading the same URL still replaces a document. Do not combine results
  // from before and after navigation, including changes inside an iframe.
  contents.on('did-start-navigation',invalidate);contents.on('did-navigate-in-page',invalidate)
  contents.on('render-process-gone',invalidate);contents.on('destroyed',invalidate)
  try{
   const output=await Promise.all(frames.map(async ({frame,url}):Promise<ReadFrame|null>=>{
    try {
     const probe=schema.parse(await this.execute(contents,frame,'read',undefined,url)) as PageProbe
     return probe.url===url?{frame,url,probe}:null
    }catch{return null}
   }))
   assertStable()
   const probes=output.filter((p):p is ReadFrame=>p!==null);if(!probes.length)throw new FrameReadError('unreadable',counts)
   // An unreadable frame may contain another player or a platform challenge.
   if(probes.length!==frames.length)throw new FrameReadError('incomplete',counts)
   return await use(probes,counts,assertStable)
  }finally{
   contents.removeListener('did-start-navigation',invalidate);contents.removeListener('did-navigate-in-page',invalidate)
   contents.removeListener('render-process-gone',invalidate);contents.removeListener('destroyed',invalidate)
  }
 }
 async read(contents: WebContents): Promise<PageProbe[]> {
  return this.withReadFrames(contents,frames=>frames.map(({probe})=>probe))
 }
 async checkPage(contents: WebContents): Promise<PageCheckResult> {
  if(contents.isLoading())return {status:'loading',frames:null}
  try{return await this.withReadFrames(contents,(frames,counts)=>summarizePage(this.platform,counts,frames.map(({probe})=>probe)))}
  catch(error){if(error instanceof FrameReadError)return {status:error.status,frames:error.frames};throw error}
 }
 async play(contents: WebContents, task: Task, enable: (target: PlaybackFrame) => void): Promise<void> {
  await this.withReadFrames(contents,async (frames,_counts,assertStable)=>{
   const observation=this.observeProbes(contents,task,frames.map(({probe})=>probe))
   if(observation.issue)throw new Error(observation.issue)
   const owner=frames.find(({probe})=>probe.media)
   if(!owner||observation.state==='ended'||observation.state==='unknown')throw new Error('无法确认可播放的播放器，请在工作台核对。')
   assertStable();enable({frame:owner.frame,url:owner.url})
   let outcome: z.infer<typeof playResultSchema>
   try{outcome=playResultSchema.parse(await this.execute(contents,owner.frame,'play',owner.probe.activeTarget??undefined,owner.url))}
   catch(error){if(error instanceof PageActionTimeoutError)throw error;assertStable();throw new Error('播放未能启动，请在工作台核对播放器、章节或网络后确认恢复。')}
   assertStable()
   if(outcome.url!==owner.url||!outcome.media||outcome.issue)throw new Error('播放器页面在启动时发生变化，请重新核对。')
   if(outcome.manualPlaybackRequired)throw new ManualPlaybackRequired()
  })
 }
 async manualObservation(contents:WebContents,task:Task,target:PlaybackFrame):Promise<Observation>{
  return this.withReadFrames(contents,frames=>{
   const probes=frames.map(f=>f.probe),observation=this.observeProbes(contents,task,probes)
   if(observation.issue)throw new Error(observation.issue)
   const owner=frames.find(f=>f.probe.media)
   if(!owner||owner.frame!==target.frame||owner.url!==target.url||observation.state==='ended')throw new Error('无法核对原页播放器，请确认恢复后重试。')
   const chapter=task.chapters[task.chapterIndex],active=probes.find(p=>p.activeChapter)
   if(active){
    const marker=active.activeTarget
    const item=marker&&active.chapters.find(c=>c.target?.selector===marker.selector&&c.target.index===marker.index&&c.target.frameUrl===marker.frameUrl&&c.target.text===marker.text)
    if(!item||item.locked||item.kind==='manual')throw new Error('无法确认当前章节可以播放，请先在平台原页核对。')
   }else if(chapterIdentityUrl(this.platform,contents.getURL())!==chapter.url)throw new Error('无法确认当前章节，请先在平台原页核对。')
   return observation
  })
 }
 async openChapter(contents: WebContents, chapter: Chapter): Promise<void> {
  const frames=this.frameSet(contents).allowed.slice(0,frameLimit).filter(f=>chapterIdentityUrl(this.platform,f.url)===chapter.target?.frameUrl)
  if(frames.length!==1)throw new Error('章节所在页面已变化，请重新读取。')
  const frame=frames[0],target=chapter.target?{...chapter.target,frameUrl:frame.url}:undefined
  await this.execute(contents,frame,'click',target,frame.url)
 }
 async pause(contents:WebContents,requiredFrame?:WebFrameMain):Promise<void>{
  const {allowed}=this.frameSet(contents),frames=allowed.slice(0,frameLimit)
  if(requiredFrame&&allowed.includes(requiredFrame)&&!frames.includes(requiredFrame))frames.push(requiredFrame)
  // Dispatch together so no pause is sent to another frame after playback has been permitted again.
  const results=await Promise.allSettled(frames.map(async frame=>this.execute(contents,frame,'pause',undefined,frame.url)))
  const owner=requiredFrame?results[frames.indexOf(requiredFrame)]:undefined
  if(results.every(r=>r.status==='rejected')||owner?.status==='rejected')throw new Error('无法控制页面，请手动处理。')
 }
 async courses(contents: WebContents, account: Account): Promise<Course[]> {
  const probes=await this.read(contents);const issue=probes.find(p=>p.issue)?.issue;if(issue)throw new Error(issue)
  const output=new Map<string,Course>()
  for(const p of probes)for(const c of p.courses){const url=courseIdentityUrl(this.platform,c.url);if(url){const id=fingerprint(account.id+'|'+url);output.set(id,{id,accountId:account.id,platform:this.platform,title:c.title,url,updatedAt:Date.now(),completion:c.completion})}}
  if(!output.size)throw new Error(this.platform==='chaoxing'
   ? '未识别到个人课程。请在工作台内点学习通自己的“课程”，看到“我学的课”和课程封面后再刷新；课表不是网课目录。如果已经在该页面，说明当前结构仍需适配。'
   : '未可靠识别到个人课程。请在工作台打开“我的课程”后重试；该页面可能尚未适配。')
  return [...output.values()]
 }
 async resolveCourseUrl(contents:WebContents,course:Course):Promise<string>{
  if(!isDirectoryCourse(this.platform,course.url)){
   if(!isPersistableCourseUrl(this.platform,course.url))throw new Error('课程入口含有临时凭据，请重新读取课程。')
   return course.url
  }
  const probes=await this.read(contents);const issue=probes.find(p=>p.issue)?.issue;if(issue)throw new Error(issue)
  const matches=[...new Set(probes.flatMap(p=>p.courses).filter(c=>courseIdentityUrl(this.platform,c.url)===course.url&&new URL(c.url).searchParams.get('ckenc')).map(c=>c.url))]
  if(matches.length!==1)throw new Error('请在工作台打开学习通“课程 → 我学的课”，刷新课程后重试。此课程需从当前账号的目录取得临时入口，应用不会保存或复用旧签名。')
  return matches[0]
 }
 async chapters(contents: WebContents, course: Course): Promise<Chapter[]> {
  let rejected={total:0,address:0,source:0,course:0}
  for(let attempt=0;attempt<3;attempt++){
   const probes=await this.read(contents);const issue=probes.find(p=>p.issue)?.issue;if(issue)throw new Error(issue)
   const output=new Map<string,Chapter>(),current={total:0,address:0,source:0,course:0}
   for(const p of probes)for(const c of p.chapters){
     current.total++
     const url=chapterIdentityUrl(this.platform,c.url),frameUrl=c.target?chapterIdentityUrl(this.platform,c.target.frameUrl):null
     const probeUrl=chapterIdentityUrl(this.platform,p.url)
     if(!url||(!c.target&&!isPersistableCourseUrl(this.platform,c.url))){current.address++;continue}
     // A target is only usable when it came from the frame that produced it.
     // Other allowed platform frames can contain a different course or stale DOM.
     if(c.target&&(!frameUrl||frameUrl!==probeUrl)){current.source++;continue}
     if(!chapterMatchesCourse(this.platform,course.url,c.url)||!chapterMatchesCourse(this.platform,course.url,c.target?.frameUrl??p.url)){current.course++;continue}
     const target=c.target?{...c.target,frameUrl:frameUrl!}:undefined
     const id=fingerprint(JSON.stringify([course.id,c.title,url,target?.selector??'',target?.index??null,target?.frameUrl??'']))
     if(!output.has(id))output.set(id,{id,courseId:course.id,title:c.title,url,kind:c.kind,locked:c.locked,completion:c.completion,target})
    }
   if(output.size)return [...output.values()]
   if(current.total>=rejected.total)rejected=current
   if(attempt<2)await new Promise(resolve=>setTimeout(resolve,400))
  }
  if(rejected.total)throw new Error(`识别到 ${rejected.total} 个章节控件，但地址或来源页面无法安全关联（地址不可用 ${rejected.address} · 来源页面不符 ${rejected.source} · 课程标识不符 ${rejected.course}）。请在平台课程页重新打开“章节/目录”，等待列表出现后重试。`)
  throw new Error('未可靠识别章节。请先点“打开原页”，在平台课程页打开“章节/目录”并等待列表出现，再回到这里选择章节；当前结构可能尚未适配。')
 }
 async observation(contents: WebContents, task: Task): Promise<Observation> {
  return this.observeProbes(contents,task,await this.read(contents))
 }
 private observeProbes(contents:WebContents, task:Task, probes:PageProbe[]):Observation {
  const total=probes.reduce((sum,probe)=>sum+videoCount(probe),0),current=total===1?probes.find(p=>p.media):undefined;const chapter=task.chapters[task.chapterIndex]
  let issue=probes.find(p=>p.issue)?.issue??null
  if(total>1&&!issue)issue='页面存在多个播放器，无法可靠确认当前章节。'
  if(current?.media?.error)issue='播放器报告错误，请检查网络或课程访问权限。'
  const active=probes.filter(p=>p.activeChapter);const expected=chapter.target?.text??chapter.title
  const matchesChapter=(p:PageProbe):boolean=>{
   if(p.activeChapter!==expected)return false
   if(!chapter.target)return true
   if(!p.activeTarget)return task.chapters.filter(c=>(c.target?.text??c.title)===expected).length===1
   const target=p.activeTarget
   const frameUrl=chapterIdentityUrl(this.platform,target.frameUrl)
   return target.selector===chapter.target.selector&&target.index===chapter.target.index&&target.text===expected&&(frameUrl===chapter.target.frameUrl||(chapter.url!==chapter.target.frameUrl&&(frameUrl===chapter.url||frameUrl===chapterIdentityUrl(this.platform,contents.getURL()))))
  }
  if(active.length>1&&!issue)issue='页面存在多个当前章节标记，无法可靠确认所选章节。'
  if(active.some(p=>!matchesChapter(p))&&!issue)issue='当前播放器对应的章节发生变化，请重新读取章节，未自动推进任务。'
  if(!active.length&&chapter.target&&chapter.url===chapter.target.frameUrl&&!issue)issue='无法核对播放器与所选章节的对应关系，请在平台人工确认。'
  const completion=active.length===1&&matchesChapter(active[0])?active[0].completion:'unknown'
  return {taskId:task.id,accountId:task.accountId,chapterId:chapter.id,generation:task.generation,observedAt:Date.now(),observedMonotonicAt:performance.now(),state:current?.media?.state??'unknown',currentTime:current?.media?.currentTime??0,duration:current?.media?.duration??0,completion,issue,url:contents.getURL()}
 }
}
