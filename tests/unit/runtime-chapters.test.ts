import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { session, WebContentsView, type BrowserWindow, type Session } from 'electron'
import { BrowserRuntime } from '../../src/main/runtime'
import { PageActionTimeoutError, PlatformAdapter } from '../../src/main/adapters/adapter'
import { ManualPlaybackRequired } from '../../src/main/core/playback'
import type { PageProbe } from '../../src/main/adapters/types'
import type { Account, Chapter, Course, Observation, Task } from '../../src/shared/contracts'

vi.mock('electron',()=>({BrowserWindow:vi.fn(),WebContentsView:vi.fn(),session:{fromPartition:vi.fn()}}))

const frameUrl='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101'
const chapterUrl='https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301'
const account:Account={id:'synthetic-account',platform:'chaoxing',label:'合成章节账号',createdAt:0,loginStatus:'unknown'}
const course:Course={id:'synthetic-course',accountId:account.id,platform:'chaoxing',title:'合成课程',url:'https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=101',updatedAt:1,completion:'unknown'}
const chapter:Chapter={id:'synthetic-chapter',courseId:'synthetic-course',title:'合成视频章节',url:chapterUrl,kind:'video',locked:false,completion:'unknown',target:{selector:'.chapter_item',text:'合成视频章节',index:0,frameUrl}}
const task:Task={id:'synthetic-task',platform:'chaoxing',accountId:account.id,courseId:chapter.courseId,title:'合成任务',chapterIds:[chapter.id],chapters:[chapter],chapterIndex:0,status:'running',reason:null,createdAt:0,updatedAt:0,position:0,currentTime:0,duration:0,playbackEnded:false,platformCompletion:'unknown',generation:1}
type ProbeChapter=PageProbe['chapters'][number]
const freshChapter=(patch:Partial<ProbeChapter>={}):ProbeChapter=>({title:chapter.title,url:chapter.url,kind:'video',locked:false,completion:'unknown',target:{...chapter.target!},...patch})
const probe=(chapters:ProbeChapter[],url=frameUrl):PageProbe=>({url,title:'合成章节目录',login:'unknown',issue:null,courses:[],chapters,activeChapter:null,completion:'unknown',media:null})

class FakeContents extends EventEmitter {
 url='';destroyed=false;mainFrame={framesInSubtree:[] as {url:string}[]}
 setAudioMuted=vi.fn();send=vi.fn();setWindowOpenHandler=vi.fn();stop=vi.fn()
 getURL(){return this.url}
 isDestroyed(){return this.destroyed}
 close(){this.destroyed=true;this.emit('destroyed')}
 loadURL=vi.fn(async(url:string)=>{this.url=url;this.mainFrame.framesInSubtree=[{url}];this.emit('did-start-navigation',{url,isMainFrame:true,isSameDocument:false},url,false,true);this.emit('did-navigate',{},url)})
}

let runtime:BrowserRuntime
let read:MockInstance<PlatformAdapter['read']>
let openChapter:MockInstance<PlatformAdapter['openChapter']>
let observation:MockInstance<PlatformAdapter['observation']>
const resultOf=(promise:Promise<void>)=>promise.then(()=>null,error=>error as Error)
const contentsFor=()=>runtime.contentsFor(account.id) as unknown as FakeContents
async function flush(){for(let n=0;n<10;n++)await Promise.resolve()}
async function openBoundCourse(){
 await runtime.browseCourse(account,course)
 const contents=contentsFor()
 contents.mainFrame.framesInSubtree=[{url:course.url},{url:frameUrl}]
 return contents
}

beforeEach(()=>{
 vi.useFakeTimers();vi.clearAllMocks()
 vi.mocked(session.fromPartition).mockImplementation(()=>Object.assign(new EventEmitter(),{setPermissionCheckHandler:vi.fn(),setPermissionRequestHandler:vi.fn(),webRequest:{onBeforeRequest:vi.fn()}}) as unknown as Session)
 vi.mocked(WebContentsView).mockImplementation(function(){return {webContents:new FakeContents(),setVisible:vi.fn(),setBounds:vi.fn()} as unknown as WebContentsView})
 const window={contentView:{addChildView:vi.fn(),removeChildView:vi.fn()},getContentSize:()=>[800,600],isMinimized:()=>false,isVisible:()=>true} as unknown as BrowserWindow
 runtime=new BrowserRuntime(window,()=>account,vi.fn(),vi.fn<(message:string)=>void>())
 read=vi.spyOn(PlatformAdapter.prototype,'read').mockResolvedValue([probe([freshChapter()])])
 openChapter=vi.spyOn(PlatformAdapter.prototype,'openChapter').mockResolvedValue(undefined)
 observation=vi.spyOn(PlatformAdapter.prototype,'observation').mockResolvedValue({taskId:task.id,accountId:account.id,chapterId:chapter.id,generation:task.generation,observedAt:0,observedMonotonicAt:0,state:'paused',currentTime:0,duration:1,completion:'unknown',issue:null,url:chapterUrl} satisfies Observation)
})
afterEach(()=>{runtime.closeAll();vi.restoreAllMocks();vi.useRealTimers()})

describe('current chapter target validation',()=>{
 it('does not substitute an identically labelled control in a different frame',async()=>{
  await openBoundCourse()
  const otherFrame=frameUrl+'&tab=other'
  read.mockResolvedValue([probe([]),probe([freshChapter({target:{...chapter.target!,frameUrl:otherFrame}})],otherFrame)])
  const result=resultOf(runtime.open(task,chapter)),contents=contentsFor()
  expect((await result)?.message).toContain('章节目录发生变化')
  expect(contents.loadURL).toHaveBeenCalledTimes(1);expect(contents.loadURL).toHaveBeenCalledWith(course.url)
  expect(openChapter).not.toHaveBeenCalled();expect(observation).not.toHaveBeenCalled()
 })

 it('stops when the same control now points to another URL',async()=>{
  await openBoundCourse()
  read.mockResolvedValue([probe([freshChapter({url:chapterUrl.replace('knowledgeid=301','knowledgeid=302')})])])
  const result=resultOf(runtime.open(task,chapter)),contents=contentsFor()
  expect((await result)?.message).toContain('章节目录发生变化')
  expect(contents.loadURL).toHaveBeenCalledTimes(1);expect(openChapter).not.toHaveBeenCalled();expect(observation).not.toHaveBeenCalled()
 })

 it('rejects multiple current matches instead of trusting the first frame',async()=>{
  await openBoundCourse()
  read.mockResolvedValue([probe([freshChapter()]),probe([freshChapter()])])
  const result=resultOf(runtime.open(task,chapter)),contents=contentsFor()
  expect((await result)?.message).toContain('章节目录发生变化')
  expect(contents.loadURL).toHaveBeenCalledTimes(1);expect(openChapter).not.toHaveBeenCalled();expect(observation).not.toHaveBeenCalled()
 })

 it.each([
  [{kind:'manual' as const},'人工'],
  [{locked:true},'尚未解锁']
 ])('stops when the current chapter changes its access or type %#',async(patch,message)=>{
  await openBoundCourse()
  read.mockResolvedValue([probe([freshChapter(patch)])])
  const result=resultOf(runtime.open(task,chapter)),contents=contentsFor()
  expect((await result)?.message).toContain(message)
  expect(contents.loadURL).toHaveBeenCalledTimes(1);expect(openChapter).not.toHaveBeenCalled();expect(observation).not.toHaveBeenCalled()
 })

 it.each(['登录已失效，请先在平台登录。','页面要求验证码，请在原页人工处理。'])('preserves a current platform challenge before opening the chapter: %s',async issue=>{
  await openBoundCourse()
  read.mockResolvedValue([{...probe([freshChapter()]),issue}])
  const result=resultOf(runtime.open(task,chapter)),contents=contentsFor()
  expect((await result)?.message).toBe(issue)
  expect(contents.loadURL).toHaveBeenCalledTimes(1);expect(openChapter).not.toHaveBeenCalled();expect(observation).not.toHaveBeenCalled()
 })

 it('does not use a chapter read that arrives after its task page was closed',async()=>{
  await openBoundCourse()
  let completeRead!:(value:PageProbe[])=>void
  read.mockReturnValue(new Promise<PageProbe[]>(resolve=>{completeRead=resolve}))
  const result=resultOf(runtime.open(task,chapter)),contents=contentsFor()
  await flush();expect(read).toHaveBeenCalledTimes(1)
  runtime.close(task.platform,task.id);completeRead([probe([freshChapter()])])
  expect(await result).toBeNull()
  expect(contents.loadURL).toHaveBeenCalledTimes(1);expect(openChapter).not.toHaveBeenCalled();expect(observation).not.toHaveBeenCalled()
 })

 it('opens the stored direct URL after one exact current target match',async()=>{
  await openBoundCourse()
  const result=resultOf(runtime.open(task,chapter)),contents=contentsFor()
  expect(await result).toBeNull();expect(contents.loadURL).toHaveBeenCalledTimes(2)
  expect(contents.loadURL).toHaveBeenNthCalledWith(2,chapterUrl)
  expect(openChapter).not.toHaveBeenCalled();expect(observation).toHaveBeenCalledTimes(1)
 })

 it('keeps the existing in-page control flow after one exact current target match',async()=>{
  await openBoundCourse()
  const inPage:Chapter={...chapter,url:frameUrl},inPageTask={...task,chapters:[inPage]}
  read.mockResolvedValue([probe([freshChapter({url:frameUrl})])])
  const result=resultOf(runtime.open(inPageTask,inPage)),contents=contentsFor()
  await flush();await vi.advanceTimersByTimeAsync(1200)
  expect(await result).toBeNull();expect(contents.loadURL).toHaveBeenCalledTimes(1)
  expect(openChapter).toHaveBeenCalledWith(contents,inPage);expect(observation).toHaveBeenCalledTimes(1)
 })

 it('closes the task page when a timed-out chapter click could still complete later',async()=>{
  await openBoundCourse()
  const inPage:Chapter={...chapter,url:frameUrl},inPageTask={...task,chapters:[inPage],chapterIds:[inPage.id]}
  openChapter.mockRejectedValue(new PageActionTimeoutError('click'))
  read.mockResolvedValue([probe([freshChapter({url:frameUrl})])])

  const contents=contentsFor()
  const result=resultOf(runtime.open(inPageTask,inPage))
  await flush()

  expect((await result)?.message).toContain('任务页面已失效')
  expect(contents.destroyed).toBe(true)
  expect(runtime.info()).toHaveLength(0)
 })

 it('invalidates the page when an older generation click times out',async()=>{
  await openBoundCourse()
  const inPage:Chapter={...chapter,url:frameUrl},firstTask={...task,chapters:[inPage],chapterIds:[inPage.id]}
  let timeOutClick!:()=>void
  openChapter.mockImplementationOnce(()=>new Promise<void>((_resolve,reject)=>{timeOutClick=()=>reject(new PageActionTimeoutError('click'))}))
  read.mockResolvedValue([probe([freshChapter({url:frameUrl})])])

  const contents=contentsFor()
  const oldResult=resultOf(runtime.open(firstTask,inPage))
  await flush()
  expect(openChapter).toHaveBeenCalledTimes(1)

  const resumedTask={...firstTask,generation:firstTask.generation+1}
  const resumedResult=resultOf(runtime.open(resumedTask,inPage))
  await flush()
  await vi.advanceTimersByTimeAsync(1200)
  expect(await resumedResult).toBeNull()

  timeOutClick()
  expect((await oldResult)?.message).toContain('任务页面已失效')
  expect(contents.destroyed).toBe(true)
  expect(runtime.info()).toHaveLength(0)
 })

 it('keeps a replacement page when a closed page click times out later',async()=>{
  await openBoundCourse()
  const inPage:Chapter={...chapter,url:frameUrl},inPageTask={...task,chapters:[inPage],chapterIds:[inPage.id]}
  let timeOutClick!:(error:Error)=>void
  openChapter.mockImplementationOnce(()=>new Promise<void>((_resolve,reject)=>{timeOutClick=reject}))
  read.mockResolvedValue([probe([freshChapter({url:frameUrl})])])

  const oldContents=contentsFor()
  const oldResult=resultOf(runtime.open(inPageTask,inPage))
  await flush()
  expect(openChapter).toHaveBeenCalledTimes(1)

  runtime.close(task.platform,task.id)
  await runtime.browse(account)
  const replacement=contentsFor()
  expect(replacement).not.toBe(oldContents)

  timeOutClick(new PageActionTimeoutError('click'))
  expect((await oldResult)?.message).toContain('任务页面已失效')
  expect(oldContents.destroyed).toBe(true)
  expect(replacement.destroyed).toBe(false)
  expect(runtime.contentsFor(account.id)).toBe(replacement)
 })

 it('rebinds a sanitized chapter identity to the fresh source URL in the open course page',async()=>{
  await runtime.browseCourse(account,course)
  const contents=contentsFor(),signedFrameUrl=frameUrl+'&enc=synthetic-context',signedChapterUrl=chapterUrl+'&stuenc=synthetic-context'
  contents.mainFrame.framesInSubtree=[{url:course.url},{url:signedFrameUrl}]
  const safeChapter:Chapter={...chapter,url:chapterUrl,target:{...chapter.target!,frameUrl}}
  const current=freshChapter({url:signedChapterUrl,target:{...chapter.target!,frameUrl:signedFrameUrl}})
  read.mockResolvedValue([probe([current])])
  const safeTask={...task,chapters:[safeChapter],chapterIds:[safeChapter.id]}
  const result=resultOf(runtime.open(safeTask,safeChapter))
  await flush();await vi.advanceTimersByTimeAsync(0)
  expect(await result).toBeNull()
  expect(contents.loadURL).toHaveBeenNthCalledWith(2,signedChapterUrl)
  expect(JSON.stringify(safeTask)).not.toMatch(/synthetic-context|stuenc|enc=/)
  expect(openChapter).not.toHaveBeenCalled()
 })

 it('refuses to restore a target chapter after its task page has closed',async()=>{
  await openBoundCourse()
  const contents=contentsFor()
  const firstOpen=resultOf(runtime.open(task,chapter))
  await flush();expect(await firstOpen).toBeNull()
  runtime.close(task.platform,task.id)
  const viewCount=vi.mocked(WebContentsView).mock.calls.length
  const result=await resultOf(runtime.open(task,chapter))
  expect(result?.message).toContain('请先打开这门课程并重新读取章节')
  expect(contents.isDestroyed()).toBe(true)
  expect(WebContentsView).toHaveBeenCalledTimes(viewCount)
 })

 it('revalidates a freshly queued chapter from its stored source frame',async()=>{
  const result=await resultOf(runtime.open(task,chapter,true)),contents=contentsFor()
  expect(result).toBeNull()
  expect(contents.loadURL).toHaveBeenNthCalledWith(1,frameUrl)
  expect(contents.loadURL).toHaveBeenNthCalledWith(2,chapterUrl)
  expect(read).toHaveBeenCalledTimes(1)
 })

 it('preserves a different course page when a stored target cannot be rebound',async()=>{
  const otherCourse={...course,id:'other-course',title:'其他课程',url:course.url.replace('courseid=101','courseid=202')}
  await runtime.browseCourse(account,otherCourse)
  const contents=contentsFor(),viewCount=vi.mocked(WebContentsView).mock.calls.length
  const result=await resultOf(runtime.open(task,chapter))
  expect(result?.message).toContain('请先打开这门课程并重新读取章节')
  expect(contents.isDestroyed()).toBe(false)
  expect(contents.loadURL).toHaveBeenCalledTimes(1)
  expect(WebContentsView).toHaveBeenCalledTimes(viewCount)
 })
})

describe('current course page rebinding',()=>{
 const chapterTab='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/stu?courseid=101&pageHeader=1&enc=synthetic-context'
 async function openChapterTab(){
  const contents=await openBoundCourse()
  contents.emit('did-start-navigation',{},chapterTab,false,true);contents.url=chapterTab;contents.emit('did-navigate',{},chapterTab)
  contents.mainFrame.framesInSubtree=[{url:chapterTab},{url:frameUrl+'&enc=synthetic-context'}]
  return contents
 }
 const inPage:Chapter={...chapter,url:frameUrl},inPageTask={...task,chapters:[inPage],chapterIds:[inPage.id]}

 it('starts from the chapter tab the user opened after restoring its course binding',async()=>{
  const contents=await openChapterTab()
  expect(runtime.courseIsOpen(account.id,course.id)).toBe(false)
  expect(runtime.restoreCourseBinding(account,course)).toBe(true)
  read.mockResolvedValue([probe([freshChapter({url:frameUrl+'&enc=synthetic-context',target:{...chapter.target!,frameUrl:frameUrl+'&enc=synthetic-context'}})],frameUrl+'&enc=synthetic-context')])
  const result=resultOf(runtime.open(inPageTask,inPage))
  await flush();await vi.advanceTimersByTimeAsync(1200)
  expect(await result).toBeNull()
  expect(contents.loadURL).toHaveBeenCalledTimes(1);expect(openChapter).toHaveBeenCalledTimes(1)
  expect(runtime.restoreCourseBinding(account,course)).toBe(false)
 })

 it('requires the binding revision to stay stable while reading chapters',async()=>{
  const contents=await openChapterTab()
  expect(runtime.restoreCourseBinding(account,course)).toBe(true)
  const revision=runtime.courseReadRevision(account.id,course)
  expect(revision).not.toBeNull()
  contents.mainFrame.framesInSubtree=[{url:chapterTab},{url:frameUrl.replace('courseid=101','courseid=202')}]
  expect(runtime.courseReadRevision(account.id,course)).toBeNull()
  contents.mainFrame.framesInSubtree=[{url:chapterTab},{url:frameUrl}]
  contents.emit('did-navigate-in-page',{},chapterTab,true)
  expect(runtime.courseReadRevision(account.id,course)).toBeNull()
 })

 it('keeps refusing a target task when the chapter tab has not been rebound',async()=>{
  const contents=await openChapterTab()
  const result=await resultOf(runtime.open(inPageTask,inPage))
  expect(result?.message).toContain('请先打开这门课程并重新读取章节')
  expect(contents.loadURL).toHaveBeenCalledTimes(1);expect(openChapter).not.toHaveBeenCalled()
 })

 it('reports only the stored courses proven by the current page',async()=>{
  await openChapterTab()
  runtime.show('chaoxing',{x:0,y:0,width:800,height:600})
  const contents=contentsFor()
  const checkPage=vi.spyOn(PlatformAdapter.prototype,'checkPage').mockResolvedValue({status:'read',frames:{eligible:2,ignored:0},layouts:['chapters'],courses:0,chapterCandidates:1,usableChapters:1,courseChecked:false,chapterAddress:{rejectedChapterUrls:0,rejectedFrameUrls:0,rejectedCourseUrls:0,noTarget:0},chapterStructure:{navigation:false,navigationHasDataUrl:false,iframes:0,iframesWithSrc:0},visibleVideos:0,finding:null})
  const other:Course={...course,id:'other-course',url:course.url.replace('courseid=101','courseid=202')},foreign:Course={...course,id:'foreign-course',accountId:'other-account'}
  expect(await runtime.checkPage('chaoxing',account.id,[course,other,foreign])).toMatchObject({mode:'browse',courseBound:false,matchingCourses:1})
  expect(checkPage).toHaveBeenCalledWith(contents,course)
  expect(runtime.courseIsOpen(account.id,course.id)).toBe(false)
 })

 it('uses the explicitly bound course and marks stale bindings unbound',async()=>{
  const contents=await openBoundCourse()
  runtime.show('chaoxing',{x:0,y:0,width:800,height:600})
  const checkPage=vi.spyOn(PlatformAdapter.prototype,'checkPage').mockResolvedValue({status:'read',frames:{eligible:2,ignored:0},layouts:['chapters'],courses:0,chapterCandidates:1,usableChapters:1,courseChecked:true,chapterAddress:{rejectedChapterUrls:0,rejectedFrameUrls:0,rejectedCourseUrls:0,noTarget:0},chapterStructure:{navigation:false,navigationHasDataUrl:false,iframes:0,iframesWithSrc:0},visibleVideos:0,finding:null})
  const samePageOtherCourse={...course,id:'duplicate-course'}

  expect(await runtime.checkPage('chaoxing',account.id,[course,samePageOtherCourse])).toMatchObject({courseBound:true,matchingCourses:2})
  expect(checkPage).toHaveBeenLastCalledWith(contents,course)

  await openChapterTab()
  expect(runtime.restoreCourseBinding(account,course)).toBe(true)
  expect(await runtime.checkPage('chaoxing',account.id,[samePageOtherCourse])).toMatchObject({courseBound:false,matchingCourses:1})
  expect(checkPage).toHaveBeenLastCalledWith(contents,samePageOtherCourse)
 })
})

describe('observation document ownership',()=>{
 it.each(['different-page','same-url-reload','child-frame'] as const)('rejects a late player result after %s navigation',async navigation=>{
  await openBoundCourse()
  await runtime.open(task,chapter)
  const contents=contentsFor(),oldObservation={taskId:task.id,accountId:account.id,chapterId:chapter.id,generation:task.generation,observedAt:1,observedMonotonicAt:1,state:'ended',currentTime:10,duration:10,completion:'complete',issue:null,url:chapterUrl} satisfies Observation
  let completeRead!:(value:Observation)=>void
  observation.mockReturnValueOnce(new Promise(resolve=>{completeRead=resolve}))
  const result=resultOf(runtime.observe(task).then(()=>{}))
  const destination=navigation==='different-page'?frameUrl:chapterUrl
  contents.emit('did-start-navigation',{url:destination,isMainFrame:navigation!=='child-frame',isSameDocument:false},destination,false,navigation!=='child-frame')
  if(navigation==='different-page'){contents.url=destination;contents.emit('did-navigate',{},destination)}
  completeRead(oldObservation)
  expect((await result)?.message).toContain('变化')
 })

 it('rejects a result from a task view that was closed while reading',async()=>{
  await openBoundCourse()
  await runtime.open(task,chapter)
  let completeRead!:(value:Observation)=>void
  observation.mockReturnValueOnce(new Promise(resolve=>{completeRead=resolve}))
  const result=resultOf(runtime.observe(task).then(()=>{}))
  runtime.close(task.platform,task.id)
  completeRead({taskId:task.id,accountId:account.id,chapterId:chapter.id,generation:task.generation,observedAt:1,observedMonotonicAt:1,state:'ended',currentTime:10,duration:10,completion:'complete',issue:null,url:chapterUrl})
  expect(await result).toBeInstanceOf(Error)
 })

 it('closes the task page when player startup times out',async()=>{
  await openBoundCourse()
  await runtime.open(task,chapter)
  const contents=contentsFor()
  vi.spyOn(PlatformAdapter.prototype,'play').mockRejectedValue(new PageActionTimeoutError('play'))

  const result=resultOf(runtime.play(task))

  expect((await result)?.message).toContain('任务页面已失效')
  expect(contents.destroyed).toBe(true)
  expect(runtime.info()).toHaveLength(0)
 })

 it('does not navigate with chapter evidence from before a same-address reload',async()=>{
  await openBoundCourse()
  let completeRead!:(value:PageProbe[])=>void
  read.mockReturnValueOnce(new Promise(resolve=>{completeRead=resolve}))
  const result=resultOf(runtime.open(task,chapter)),contents=contentsFor()
  await flush()
  contents.emit('did-start-navigation',{url:frameUrl,isMainFrame:true,isSameDocument:false},frameUrl,false,true)
  completeRead([probe([freshChapter()])])
  expect((await result)?.message).toContain('变化')
  expect(contents.loadURL).toHaveBeenCalledTimes(1)
  expect(openChapter).not.toHaveBeenCalled();expect(observation).not.toHaveBeenCalled()
 })
})

describe('manual playback observation clock',()=>{
 it('requires monotonic media progress even if the wall clock moves backward',async()=>{
  const contents=await openBoundCourse(),target={frame:contents.mainFrame as never,url:chapterUrl}
  vi.spyOn(PlatformAdapter.prototype,'play').mockImplementation(async(_contents,_task,onTarget)=>{onTarget(target);throw new ManualPlaybackRequired()})
  vi.spyOn(PlatformAdapter.prototype,'pause').mockResolvedValue(undefined)
  await runtime.open(task,chapter);await expect(runtime.play(task)).rejects.toBeInstanceOf(ManualPlaybackRequired)
  await runtime.pause(task,true);runtime.show(task.platform,{x:0,y:0,width:800,height:600})
  vi.useRealTimers()
  const wall=Date.now(),monotonic=performance.now(),observationAt=(observedAt:number,observedMonotonicAt:number,state:Observation['state'],currentTime:number):Observation=>({taskId:task.id,accountId:task.accountId,chapterId:chapter.id,generation:task.generation,observedAt,observedMonotonicAt,state,currentTime,duration:10,completion:'unknown',issue:null,url:chapterUrl})
  let release!:(value:Observation)=>void
  const manual=vi.spyOn(PlatformAdapter.prototype,'manualObservation')
   .mockResolvedValueOnce(observationAt(wall,monotonic,'paused',1))
   .mockResolvedValueOnce(observationAt(wall-60000,monotonic,'playing',1.1))
   .mockReturnValueOnce(new Promise(resolve=>{release=resolve}))
  const waiting=runtime.waitForManualPlay(task)
  const waitForReads=async(count:number)=>{for(let attempt=0;attempt<50&&manual.mock.calls.length<count;attempt++)await new Promise(resolve=>setTimeout(resolve,50))}
  await waitForReads(2)
  expect(manual).toHaveBeenCalledTimes(2)
  let settled=false;void waiting.then(()=>{settled=true});await flush();expect(settled).toBe(false)
  await waitForReads(3);expect(settled).toBe(false)
  release(observationAt(wall-60000,monotonic+750,'playing',1.2))
  expect(await waiting).toMatchObject({state:'playing',observedAt:wall-60000,observedMonotonicAt:monotonic+750})
 })
})
