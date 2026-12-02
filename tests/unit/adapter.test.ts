import { afterEach, describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import type { Chapter, Task } from '../../src/shared/contracts'
import { PageActionTimeoutError, PlatformAdapter, within } from '../../src/main/adapters/adapter'
import { summarizePage } from '../../src/main/adapters/page-check'
import { isPersistableCourseUrl } from '../../src/main/core/security'
import type { PageProbe } from '../../src/main/adapters/types'
import { makeAccount, makeCourse } from './helpers'

const identity='https://v24.chaoxing.com/courselist/opencoursenewfy?role=3&courseId=101&clazzId=201&cpi=301'
const page=(urls=[identity+'&ckenc=synthetic-first']):PageProbe=>({url:'https://v24.chaoxing.com/wfw/courselist/course3?space_token=synthetic-context',title:'脱敏课程目录',login:'unknown',issue:null,chapters:[],activeChapter:null,completion:'unknown',media:null,courses:urls.map(url=>({title:'脱敏课程甲',url,completion:'unknown',locked:false,kind:'unknown'}))})
const contents={} as WebContents
afterEach(()=>vi.useRealTimers())
describe('platform action deadlines',()=>{
 it.each(['click','play'] as const)('marks timed-out %s scripts so their page can be invalidated',async operation=>{
  vi.useFakeTimers()
  const result=within(new Promise<never>(()=>{}),10,operation)
  const settled=result.then(()=>null,error=>error)
  await vi.advanceTimersByTimeAsync(10)
  await expect(settled).resolves.toBeInstanceOf(PageActionTimeoutError)
 })
})
describe('signed course entry resolution',()=>{
 it('never returns signed entry or directory credentials in persisted courses',async()=>{
  const a=new PlatformAdapter('chaoxing');vi.spyOn(a,'read').mockResolvedValue([page()])
  const courses=await a.courses(contents,makeAccount())
  expect(courses).toHaveLength(1);expect(courses[0].url).toBe(identity)
  expect(JSON.stringify(courses)).not.toMatch(/ckenc|space_token|synthetic-/)
  const id=courses[0].id;vi.mocked(a.read).mockResolvedValue([page([identity+'&ckenc=synthetic-second'])])
  expect((await a.courses(contents,makeAccount()))[0].id).toBe(id)
  expect(await a.resolveCourseUrl(contents,courses[0])).toBe(identity+'&ckenc=synthetic-second')
 })
 it('requires the current directory, matching course identifiers and no login challenge',async()=>{
  const a=new PlatformAdapter('chaoxing');vi.spyOn(a,'read').mockResolvedValue([page()]);const [course]=await a.courses(contents,makeAccount())
  vi.mocked(a.read).mockResolvedValue([page([])]);await expect(a.resolveCourseUrl(contents,course)).rejects.toThrow('当前账号')
  vi.mocked(a.read).mockResolvedValue([page([identity.replace('clazzId=201','clazzId=202')+'&ckenc=synthetic'])]);await expect(a.resolveCourseUrl(contents,course)).rejects.toThrow('当前账号')
  vi.mocked(a.read).mockResolvedValue([{...page(),issue:'登录已失效'}]);await expect(a.resolveCourseUrl(contents,course)).rejects.toThrow('登录已失效')
 })
 it('refuses multiple competing entries instead of guessing a signature',async()=>{
  const a=new PlatformAdapter('chaoxing');vi.spyOn(a,'read').mockResolvedValue([page()]);const [course]=await a.courses(contents,makeAccount())
  vi.mocked(a.read).mockResolvedValue([page([identity+'&ckenc=synthetic-a',identity+'&ckenc=synthetic-b'])]);await expect(a.resolveCourseUrl(contents,course)).rejects.toThrow('当前账号')
 })
 it('refuses a directory link that contains only the unsigned stored identity',async()=>{
  const a=new PlatformAdapter('chaoxing');vi.spyOn(a,'read').mockResolvedValue([page()]);const [course]=await a.courses(contents,makeAccount())
  vi.mocked(a.read).mockResolvedValue([page([identity])]);await expect(a.resolveCourseUrl(contents,course)).rejects.toThrow('当前账号')
 })
})

describe('chapter identity and observation',()=>{
 const course=makeCourse()
 const chapter=(index:number):Chapter=>({id:'chapter-'+index,courseId:course.id,title:'视频 导论',url:course.url,kind:'video',locked:false,completion:'unknown',target:{selector:'.chapter_item',text:'视频 导论',index,frameUrl:course.url}})
 const task=(chapters=[chapter(0),chapter(1)]):Task=>({id:'task',platform:course.platform,accountId:course.accountId,courseId:course.id,title:course.title,chapterIds:chapters.map(c=>c.id),chapters,chapterIndex:0,status:'running',reason:null,createdAt:1,updatedAt:1,position:1,currentTime:0,duration:0,playbackEnded:false,platformCompletion:'unknown',generation:1})
 const observedContents={getURL:()=>course.url} as WebContents
 const probe=(activeIndex=0):PageProbe=>({...page(),url:course.url,courses:[],chapters:[],activeChapter:'视频 导论',activeTarget:chapter(activeIndex).target,completion:'complete',media:{state:'playing',currentTime:3,duration:10,error:false}})
 it('preserves player action timeout when navigation changes while the script is pending',async()=>{
  vi.useFakeTimers()
  const mainFrame={url:course.url,detached:false,framesInSubtree:[] as unknown[]}
  mainFrame.framesInSubtree=[mainFrame]
  let playStarted=false
  const liveContents=Object.assign(new EventEmitter(),{isDestroyed:()=>false,getURL:()=>course.url,mainFrame,executeJavaScriptInIsolatedWorld:vi.fn()
   .mockResolvedValueOnce(probe(0)).mockImplementationOnce(()=>{playStarted=true;return new Promise(()=>{})})}) as unknown as WebContents
  const action=new PlatformAdapter('chaoxing').play(liveContents,task(),vi.fn())
  const settled=action.then(()=>null,error=>error)
  for(let index=0;index<10&&!playStarted;index++)await Promise.resolve()
  expect(playStarted).toBe(true)
  liveContents.emit('did-navigate-in-page',{},course.url+'#changed',true)
  await vi.advanceTimersByTimeAsync(7000)
  await expect(settled).resolves.toBeInstanceOf(PageActionTimeoutError)
 })
 it('keeps same-title in-page chapter targets distinct and stable across reads',async()=>{
  const a=new PlatformAdapter('chaoxing');vi.spyOn(a,'read').mockResolvedValue([{...probe(),chapters:[chapter(0),chapter(1)]}])
  const first=await a.chapters(contents,course),second=await a.chapters(contents,course)
  expect(first).toHaveLength(2);expect(new Set(first.map(c=>c.id)).size).toBe(2)
  expect(first.map(c=>c.id)).toEqual(second.map(c=>c.id));expect(first.map(c=>c.target?.index)).toEqual([0,1])
 })
 it('returns safe chapter identities when source and link URLs carry temporary context',async()=>{
  const a=new PlatformAdapter('chaoxing'),rawFrame='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&enc=synthetic-context'
  const rawUrl='https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301&stuenc=synthetic-context'
  const rawChapter={...chapter(0),url:rawUrl,target:{...chapter(0).target!,frameUrl:rawFrame}}
  vi.spyOn(a,'read').mockResolvedValue([{...probe(),url:rawFrame,chapters:[rawChapter]}])
  const result=await a.chapters(contents,course)
  expect(result).toHaveLength(1)
  expect(result[0].url).toBe('https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301')
  expect(result[0].target?.frameUrl).toBe('https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101')
  expect(JSON.stringify(result)).not.toMatch(/synthetic-context|stuenc/)
  expect(isPersistableCourseUrl('chaoxing',rawFrame)).toBe(false)
 })
 it('rejects a chapter link whose course identifiers disagree with the selected course',async()=>{
  const a=new PlatformAdapter('chaoxing'),courseUrl='https://v24.chaoxing.com/courselist/opencoursenewfy?role=3&courseId=101&clazzId=201&cpi=301',frameUrl='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&clazzid=201&cpi=301'
  const selected={...course,url:courseUrl},candidate={...chapter(0),url:'https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=202&knowledgeid=301',target:{...chapter(0).target!,frameUrl}}
  vi.spyOn(a,'read').mockResolvedValue([{...probe(),url:frameUrl,chapters:[candidate]}])
  await expect(a.chapters(contents,selected)).rejects.toThrow('识别到 1 个章节控件，但地址或来源页面无法安全关联（地址不可用 0 · 来源页面不符 0 · 课程标识不符 1）')
 })
 it.each([
  ['complete identifiers', 'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&clazzid=201&cpi=301', true],
  ['missing clazzid', 'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&cpi=301', false],
  ['missing cpi', 'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&clazzid=201', true],
  ['conflicting cpi', 'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&clazzid=201&cpi=302', false],
  ['duplicate cpi', 'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&clazzid=201&cpi=301&cPi=301', false]
 ])('requires v24 course and class identifiers while treating cpi as optional: %s',async(_name,frameUrl,accepted)=>{
  const a=new PlatformAdapter('chaoxing'),courseUrl='https://v24.chaoxing.com/courselist/opencoursenewfy?role=3&courseId=101&clazzId=201&cpi=301',selected={...course,url:courseUrl}
  const candidate={...chapter(0),url:frameUrl+'&knowledgeid=301',target:{...chapter(0).target!,frameUrl}}
  vi.spyOn(a,'read').mockResolvedValue([{...probe(),url:frameUrl,chapters:[candidate]}])
  const result=a.chapters(contents,selected)
  if(accepted)expect(await result).toHaveLength(1)
  else await expect(result).rejects.toThrow('课程标识不符 1')
 })
 it('retains the largest rejected candidate count across empty retries',async()=>{
  const a=new PlatformAdapter('chaoxing'),badChapter={...chapter(0),url:'https://outside.example/lesson',target:{...chapter(0).target!,frameUrl:course.url}},first={...probe(),chapters:[badChapter]}
  vi.spyOn(a,'read').mockResolvedValueOnce([first]).mockResolvedValueOnce([{...probe(),chapters:[]}]).mockResolvedValueOnce([{...probe(),chapters:[]}])
  await expect(a.chapters(contents,course)).rejects.toThrow('识别到 1 个章节控件，但地址或来源页面无法安全关联（地址不可用 1 · 来源页面不符 0 · 课程标识不符 0）')
 })
 it('reports all chapters usable through safe identities without exposing temporary values',()=>{
  const rawFrame='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&enc=synthetic-context'
  const rawUrl='https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301&enc=synthetic-context'
  const chapters=Array.from({length:12},(_,index)=>({...chapter(index),url:rawUrl.replace('knowledgeid=301',`knowledgeid=${301+index}`),target:{...chapter(index).target!,frameUrl:rawFrame,index}}))
  const result=summarizePage('chaoxing',{eligible:2,ignored:0},[{...probe(),url:rawFrame,chapters}])
  expect(result).toMatchObject({status:'read',chapterCandidates:12,usableChapters:12,courseChecked:false,chapterAddress:{rejectedChapterUrls:0,rejectedFrameUrls:0,rejectedCourseUrls:0,noTarget:0},finding:null})
  expect(JSON.stringify(result)).not.toMatch(/synthetic-context|enc=/)
 })
 it('rejects a chapter target whose source page differs from the probe page',()=>{
  const source='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101'
  const otherSource='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=202'
  const candidate={...chapter(0),url:source,target:{...chapter(0).target!,frameUrl:otherSource}}
  const result=summarizePage('chaoxing',{eligible:1,ignored:0},[{...probe(),url:source,chapters:[candidate]}])
  expect(result).toMatchObject({chapterCandidates:1,usableChapters:0,courseChecked:false,chapterAddress:{rejectedChapterUrls:0,rejectedFrameUrls:1,rejectedCourseUrls:0,noTarget:0},finding:'chapter-address'})
 })
 it('resolves a stored safe frame identity to one live frame for native chapter controls',async()=>{
  const rawFrame='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&enc=synthetic-context'
  const mainFrame={url:'https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=101',detached:false,framesInSubtree:[] as unknown[]}
  const childFrame={url:rawFrame,detached:false,executeJavaScript:vi.fn().mockResolvedValue(null)}
  mainFrame.framesInSubtree=[mainFrame,childFrame]
  const liveContents={isDestroyed:()=>false,mainFrame} as unknown as WebContents
  const safeTarget={...chapter(0).target!,frameUrl:'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101'}
  await new PlatformAdapter('chaoxing').openChapter(liveContents,{...chapter(0),url:safeTarget.frameUrl,target:safeTarget})
  expect(childFrame.executeJavaScript).toHaveBeenCalledTimes(1)
  expect(childFrame.executeJavaScript.mock.calls[0][0]).toContain(rawFrame)
 })
 it('rejects the wrong active target even when its caption matches',async()=>{
  const a=new PlatformAdapter('chaoxing');vi.spyOn(a,'read').mockResolvedValue([probe(1)])
  const result=await a.observation(observedContents,task())
  expect(result.issue).toContain('章节发生变化');expect(result.completion).toBe('unknown')
 })
 it('accepts the selected active target among same-title chapters',async()=>{
  const a=new PlatformAdapter('chaoxing');vi.spyOn(a,'read').mockResolvedValue([probe(0)])
  const result=await a.observation(observedContents,task())
  expect(result.issue).toBeNull();expect(result.completion).toBe('complete')
 })
 it('accepts a direct chapter target on the currently loaded final page',async()=>{
  const a=new PlatformAdapter('chaoxing'),c=chapter(0);c.url=course.url+'?chapter=0'
  const finalUrl=course.url+'?chapter=0&view=player',p=probe();p.url=finalUrl;p.activeTarget={...c.target!,frameUrl:finalUrl}
  vi.spyOn(a,'read').mockResolvedValue([p])
  expect((await a.observation({getURL:()=>finalUrl} as WebContents,task([c]))).issue).toBeNull()
 })
 it('requires target evidence when legacy probes cannot distinguish same-title chapters',async()=>{
  const a=new PlatformAdapter('chaoxing'),legacy=probe();delete legacy.activeTarget;vi.spyOn(a,'read').mockResolvedValue([legacy])
  expect((await a.observation(observedContents,task())).issue).toContain('章节发生变化')
 })
 it('retains unique-title legacy probe compatibility',async()=>{
  const a=new PlatformAdapter('chaoxing'),legacy=probe();delete legacy.activeTarget;vi.spyOn(a,'read').mockResolvedValue([legacy])
  expect((await a.observation(observedContents,task([chapter(0)]))).issue).toBeNull()
 })
 it('does not select completion from competing active frames',async()=>{
  const a=new PlatformAdapter('chaoxing');vi.spyOn(a,'read').mockResolvedValue([probe(),{...probe(),media:null}])
  const result=await a.observation(observedContents,task())
  expect(result.issue).toContain('多个当前章节');expect(result.completion).toBe('unknown')
 })
 it('does not read playback from a lone frame when another frame contains two videos',async()=>{
  const a=new PlatformAdapter('chaoxing');vi.spyOn(a,'read').mockResolvedValue([probe(),{...page(),visibleVideos:2}])
  expect(await a.observation(observedContents,task())).toMatchObject({state:'unknown',issue:expect.stringContaining('多个播放器')})
 })
 it('preserves an explicit ambiguous-current issue when no active target is chosen',async()=>{
  const a=new PlatformAdapter('chaoxing');vi.spyOn(a,'read').mockResolvedValue([{...probe(),activeChapter:null,activeTarget:null,issue:'页面存在多个当前章节标记，无法可靠确认所选章节。'}])
  const result=await a.observation(observedContents,task())
  expect(result.issue).toContain('多个当前章节');expect(result.completion).toBe('unknown')
 })
 it('validates a legacy probe payload without requiring the new target field',async()=>{
  const a=new PlatformAdapter('chaoxing'),legacy=probe();delete legacy.activeTarget
  const frame={url:course.url,detached:false},wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false,mainFrame:frame,executeJavaScriptInIsolatedWorld:vi.fn().mockResolvedValue(legacy)})
  Object.assign(frame,{framesInSubtree:[frame]})
  expect(await a.read(wc as unknown as WebContents)).toEqual([legacy])
 })
})

describe('probe document lifetime',()=>{
 it.each(['same-url-reload','child-navigation','in-page-navigation','frame-detached','frame-added','render-exit','destroyed'] as const)('rejects old probes after %s and removes temporary listeners',async change=>{
  const a=new PlatformAdapter('chaoxing'),payload=page(),frame={url:payload.url,detached:false}
  Object.assign(frame,{framesInSubtree:[frame]})
  let completeProbe!:(value:PageProbe)=>void
  const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false,mainFrame:frame,executeJavaScriptInIsolatedWorld:vi.fn().mockReturnValue(new Promise(resolve=>{completeProbe=resolve}))})
  const reading=a.read(wc as unknown as WebContents)
  if(change==='frame-detached')frame.detached=true
  else if(change==='frame-added')Object.assign(frame,{framesInSubtree:[frame,{url:'https://mooc1.chaoxing.com/player',detached:false}]})
  else if(change==='render-exit')wc.emit('render-process-gone',{}, {reason:'crashed'})
  else if(change==='destroyed')wc.emit('destroyed')
  else if(change==='in-page-navigation')wc.emit('did-navigate-in-page',{},payload.url+'#next',true)
  else wc.emit('did-start-navigation',{url:payload.url,isMainFrame:change!=='child-navigation',isSameDocument:false},payload.url,false,change!=='child-navigation')
  completeProbe(payload)
  await expect(reading).rejects.toThrow('变化')
  for(const event of ['did-start-navigation','did-navigate-in-page','render-process-gone','destroyed'])expect(wc.listenerCount(event)).toBe(0)
 })

 it('removes lifetime listeners after a normal successful read',async()=>{
  const a=new PlatformAdapter('chaoxing'),payload=page(),frame={url:payload.url,detached:false}
  Object.assign(frame,{framesInSubtree:[frame]})
  const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false,mainFrame:frame,executeJavaScriptInIsolatedWorld:vi.fn().mockResolvedValue(payload)})
  expect(await a.read(wc as unknown as WebContents)).toEqual([payload])
  for(const event of ['did-start-navigation','did-navigate-in-page','render-process-gone','destroyed'])expect(wc.listenerCount(event)).toBe(0)
 })

 it('removes lifetime listeners when no probe could be read',async()=>{
  const a=new PlatformAdapter('chaoxing'),frame={url:page().url,detached:false}
  Object.assign(frame,{framesInSubtree:[frame]})
  const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false,mainFrame:frame,executeJavaScriptInIsolatedWorld:vi.fn().mockRejectedValue(new Error('synthetic unavailable frame'))})
  await expect(a.read(wc as unknown as WebContents)).rejects.toThrow('无法读取')
  for(const event of ['did-start-navigation','did-navigate-in-page','render-process-gone','destroyed'])expect(wc.listenerCount(event)).toBe(0)
 })

 it('does not return a completed player when an allowed child frame could not be read',async()=>{
  const a=new PlatformAdapter('chaoxing'),payload={...page(),media:{state:'ended' as const,currentTime:10,duration:10,error:false}}
  const child={url:'https://mooc1.chaoxing.com/player',detached:false,executeJavaScript:vi.fn().mockRejectedValue(new Error('synthetic unavailable child'))}
  const frame={url:payload.url,detached:false,framesInSubtree:[] as unknown[]};frame.framesInSubtree=[frame,child]
  const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false,mainFrame:frame,executeJavaScriptInIsolatedWorld:vi.fn().mockResolvedValue(payload)})
  await expect(a.read(wc as unknown as WebContents)).rejects.toThrow('嵌套页面')
  for(const event of ['did-start-navigation','did-navigate-in-page','render-process-gone','destroyed'])expect(wc.listenerCount(event)).toBe(0)
 })

 it('rejects an invalid child payload instead of ignoring its playback or challenge state',async()=>{
  const a=new PlatformAdapter('chaoxing'),payload=page()
  const child={url:'https://mooc1.chaoxing.com/player',detached:false,executeJavaScript:vi.fn().mockResolvedValue({media:{state:'unknown'}})}
  const frame={url:payload.url,detached:false,framesInSubtree:[] as unknown[]};frame.framesInSubtree=[frame,child]
  const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false,mainFrame:frame,executeJavaScriptInIsolatedWorld:vi.fn().mockResolvedValue(payload)})
  await expect(a.read(wc as unknown as WebContents)).rejects.toThrow('嵌套页面')
 })
})

describe('read-only page check and playback selection',()=>{
 const course=makeCourse()
 const chapter:Chapter={id:'chapter',courseId:course.id,title:'测试视频',url:course.url,kind:'video',locked:false,completion:'unknown'}
 const task:Task={id:'task',platform:course.platform,accountId:course.accountId,courseId:course.id,title:course.title,chapterIds:[chapter.id],chapters:[chapter],chapterIndex:0,status:'running',reason:null,createdAt:1,updatedAt:1,position:1,currentTime:0,duration:0,playbackEnded:false,platformCompletion:'unknown',generation:1}
 const player=(url:string):PageProbe=>({...page([]),url,visibleVideos:1,media:{state:'paused',currentTime:1,duration:10,error:false}})
 function fixture(main:PageProbe,childValues:PageProbe[]=[]){
  const children=childValues.map(probe=>({url:probe.url,detached:false,executeJavaScript:vi.fn().mockResolvedValue(probe)}))
  const frame={url:main.url,detached:false,framesInSubtree:[] as ({url:string;detached:boolean})[]}
  frame.framesInSubtree=[frame,...children]
  const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false,isLoading:vi.fn(()=>false),getURL:()=>frame.url,mainFrame:frame,executeJavaScriptInIsolatedWorld:vi.fn().mockResolvedValue(main)})
  return {wc,frame,children,contents:wc as unknown as WebContents}
 }
 it('projects only fixed layout markers and counts from signed directories and course content',async()=>{
  const directory={...page(),title:'synthetic-private-name',issue:'synthetic-private-detail',visibleVideos:0}
  const {contents,children}=fixture({...page([]),url:'https://i.chaoxing.com/',visibleVideos:0},[directory,{...page([]),url:'https://other.example.test/secret'}])
  const result=await new PlatformAdapter('chaoxing').checkPage(contents)
  expect(result).toEqual({status:'read',frames:{eligible:2,ignored:1},layouts:['chaoxing-space','chaoxing-v24-directory','directory'],courses:1,chapterCandidates:0,usableChapters:0,courseChecked:false,chapterAddress:{rejectedChapterUrls:0,rejectedFrameUrls:0,rejectedCourseUrls:0,noTarget:0},chapterStructure:{navigation:false,navigationHasDataUrl:false,iframes:0,iframesWithSrc:0},visibleVideos:0,finding:'page-prompt'})
  expect(children[1].executeJavaScript).not.toHaveBeenCalled()
 })
 it('does not report usable results for an unreadable nested page',async()=>{
  const {contents,children}=fixture(page(),[player('https://mooc1.chaoxing.com/player')]);children[0].executeJavaScript.mockRejectedValue(new Error('private-iframe-error'))
  expect(await new PlatformAdapter('chaoxing').checkPage(contents)).toEqual({status:'incomplete',frames:{eligible:2,ignored:0}})
 })
 it('does not silently drop candidate frames at the frame limit',async()=>{
  const {contents,wc,children}=fixture(page(),Array.from({length:20},(_,n)=>player(`https://mooc1.chaoxing.com/player?fixture=${n}`)))
  const a=new PlatformAdapter('chaoxing')
  expect(await a.checkPage(contents)).toEqual({status:'frame-limit',frames:{eligible:21,ignored:0}})
  await expect(a.read(contents)).rejects.toThrow('框架过多')
  expect(wc.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled()
  expect(children.every(frame=>frame.executeJavaScript.mock.calls.length===0)).toBe(true)
 })
 it('dispatches play once, only to the uniquely identified iframe',async()=>{
  const {contents,wc,children}=fixture({...page([]),url:course.url},[player('https://mooc1.chaoxing.com/player'),{...page([]),url:'https://mooc1.chaoxing.com/side-panel'}])
  const enable=vi.fn()
  await new PlatformAdapter('chaoxing').play(contents,task,enable)
  expect(enable).toHaveBeenCalledTimes(1)
  expect(wc.executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(1)
  expect(children[0].executeJavaScript).toHaveBeenCalledTimes(2)
  expect(children[0].executeJavaScript.mock.calls[1][0]).toContain(',"play",null,"https://mooc1.chaoxing.com/player")')
  expect(children[1].executeJavaScript).toHaveBeenCalledTimes(1)
 })
 it.each([1,2])('does not enable playback with %s additional videos in another frame',async visibleVideos=>{
  const url='https://mooc1.chaoxing.com/player',first=player(course.url)
  const {contents,wc,children}=fixture(first,[visibleVideos===1?player(url):{...page([]),url,visibleVideos:2}])
  const enable=vi.fn()
  await expect(new PlatformAdapter('chaoxing').play(contents,task,enable)).rejects.toThrow('多个播放器')
  expect(enable).not.toHaveBeenCalled()
  expect(wc.executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(1)
  expect(children[0].executeJavaScript).toHaveBeenCalledTimes(1)
 })
 it('does not enable playback if the selected frame was replaced while checking',async()=>{
  const playerPage=player('https://mooc1.chaoxing.com/player')
  const {contents,frame,children}=fixture({...page([]),url:course.url},[playerPage]);const child=children[0]
  child.executeJavaScript.mockImplementationOnce(async()=>{
   frame.framesInSubtree=[frame,{...child}]
   return playerPage
  })
  const enable=vi.fn()
  await expect(new PlatformAdapter('chaoxing').play(contents,task,enable)).rejects.toThrow('变化')
  expect(enable).not.toHaveBeenCalled()
  expect(child.executeJavaScript).toHaveBeenCalledTimes(1)
 })
 it('cannot hand off to another frame even when the same URL still has one video',async()=>{
  const child=player('https://mooc1.chaoxing.com/player'),{contents,frame,children}=fixture({...page([]),url:course.url},[child])
  const a=new PlatformAdapter('chaoxing'),target={frame:children[0] as unknown as WebContents['mainFrame'],url:child.url}
  expect(await a.manualObservation(contents,task,target)).toMatchObject({state:'paused',chapterId:chapter.id})
  frame.framesInSubtree=[frame,{...children[0]}]
  await expect(a.manualObservation(contents,task,target)).rejects.toThrow('无法核对原页播放器')
 })
 it('rechecks the lock of a chapter in the outer document before granting a handoff',async()=>{
  const marker={selector:'.chapter_item',text:chapter.title,index:0,frameUrl:course.url}
  const main={...page([]),url:course.url,activeChapter:chapter.title,activeTarget:marker,chapters:[{...chapter,target:marker,locked:true}]}
  const child=player('https://mooc1.chaoxing.com/player'),{contents,children}=fixture(main,[child])
  const target={frame:children[0] as unknown as WebContents['mainFrame'],url:child.url}
  await expect(new PlatformAdapter('chaoxing').manualObservation(contents,task,target)).rejects.toThrow('无法确认当前章节可以播放')
 })
 it('reports a pause failure if the frame that held the manual grant could not be stopped',async()=>{
  const child=player('https://mooc1.chaoxing.com/player'),{contents,children}=fixture({...page([]),url:course.url},[child])
  children[0].executeJavaScript.mockRejectedValueOnce(new Error('fixture frame unavailable'))
  await expect(new PlatformAdapter('chaoxing').pause(contents,children[0] as unknown as WebContents['mainFrame'])).rejects.toThrow('无法控制页面')
 })
})
