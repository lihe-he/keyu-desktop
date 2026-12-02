// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&enc=synthetic-context"}
import { EventEmitter } from 'node:events'
import type { WebContents, WebFrameMain } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PlatformAdapter } from '../../src/main/adapters/adapter'
import { probeDocument } from '../../src/main/adapters/probe'
import { recipes } from '../../src/main/adapters/recipes'
import { makeCourse } from './helpers'

const course = makeCourse()

beforeEach(() => {
 document.body.innerHTML = `
  <ul id="chapter-tree">
   <li id="cur301" data-knowledgeid="301">
    <a href="https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&amp;knowledgeid=301&amp;stuenc=synthetic-link"><span class="chapter_title">视频 第一节</span></a>
   </li>
   <li><div class="posCatalog_select" id="cur302"><span class="posCatalog_name" title="视频 第二节">视频 第二节</span></div></li>
   <li id="cur303" data-knowledgeid="303"><a href="https://example.org/knowledge/cards?knowledgeid=303">视频 外站章节</a></li>
  </ul>`
 vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({x:0,y:0,width:200,height:80,top:0,left:0,right:200,bottom:80,toJSON:()=>({})})
})

afterEach(() => vi.restoreAllMocks())

it('keeps DOM candidates, normalized chapters, and page-check counts consistent', async () => {
 document.body.insertAdjacentHTML('beforeend','<li dataname="zj"><a title="章节" data-url="https://private.example/chapter?token=never-return">章节</a></li><iframe id="frame_content-zj" src="https://private.example/frame?token=never-return"></iframe>')
 const rawProbe = await probeDocument(recipes.chaoxing)
 expect(rawProbe.chapters).toHaveLength(3)
 expect(rawProbe.chapters.map(chapter => chapter.title)).toEqual(['视频 第一节', '视频 第二节', '视频 外站章节'])
 expect(rawProbe.chapters[0].url).toContain('stuenc=synthetic-link')
 expect(rawProbe.chapters[1].url).toContain('enc=synthetic-context')

 const frame = {
  url: location.href,
  detached: false,
  framesInSubtree: [] as WebFrameMain[],
 } as unknown as WebFrameMain & { framesInSubtree: WebFrameMain[] }
 frame.framesInSubtree = [frame]
 const contents = Object.assign(new EventEmitter(), {
  mainFrame: frame,
  isDestroyed: () => false,
  isLoading: () => false,
  executeJavaScriptInIsolatedWorld: vi.fn(async () => probeDocument(recipes.chaoxing)),
 }) as unknown as WebContents
 const adapter = new PlatformAdapter('chaoxing')

 const pageCheck = await adapter.checkPage(contents)
 const chapters = await adapter.chapters(contents, course)

 expect(pageCheck).toMatchObject({status:'read',chapterCandidates:3,usableChapters:2,courseChecked:false,chapterAddress:{rejectedChapterUrls:1,rejectedFrameUrls:0,rejectedCourseUrls:0,noTarget:0},finding:null})
 expect(pageCheck).toMatchObject({chapterStructure:{navigation:true,navigationHasDataUrl:true,iframes:1,iframesWithSrc:1}})
 expect(chapters.map(chapter => chapter.title)).toEqual(['视频 第一节', '视频 第二节'])
 expect(chapters[0].url).toBe('https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301')
 expect(chapters[1].url).toBe('https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101')
 expect(JSON.stringify(chapters)).not.toMatch(/synthetic-context|synthetic-link|stuenc|enc=/)
 expect(JSON.stringify(pageCheck)).not.toMatch(/synthetic-context|synthetic-link|example\.org/)
 expect(JSON.stringify(pageCheck)).not.toMatch(/private\.example|token=never-return|data-url|frame_content/)
 expect(pageCheck.frames).toEqual({eligible:1,ignored:0})
})

it('explains when chapter controls exist but every address is rejected', async () => {
 document.body.innerHTML='<a class="chapter_item" href="https://example.org/knowledge/cards?knowledgeid=303">视频 外站章节</a>'
 const frame = {
  url: location.href,
  detached: false,
  framesInSubtree: [] as WebFrameMain[],
 } as unknown as WebFrameMain & { framesInSubtree: WebFrameMain[] }
 frame.framesInSubtree = [frame]
 const contents = Object.assign(new EventEmitter(), {
  mainFrame: frame,
  isDestroyed: () => false,
  isLoading: () => false,
  executeJavaScriptInIsolatedWorld: vi.fn(async () => probeDocument(recipes.chaoxing)),
 }) as unknown as WebContents

 const error=await new PlatformAdapter('chaoxing').chapters(contents, course).then(()=>null,(reason:unknown)=>reason)
 expect(error).toBeInstanceOf(Error)
 expect((error as Error).message).toBe('识别到 1 个章节控件，但地址或来源页面无法安全关联（地址不可用 1 · 来源页面不符 0 · 课程标识不符 0）。请在平台课程页重新打开“章节/目录”，等待列表出现后重试。')
 expect((error as Error).message).not.toMatch(/https?:\/\/|example\.org|knowledgeid/)
})

it('rejects a chapter target sourced from a different allowed frame', async () => {
 const source = 'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=202'
 const chapter = 'https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301'
 const frame = {
  url: source,
  detached: false,
  framesInSubtree: [] as WebFrameMain[],
 } as unknown as WebFrameMain & { framesInSubtree: WebFrameMain[] }
 frame.framesInSubtree = [frame]
 const contents = Object.assign(new EventEmitter(), {
  mainFrame: frame,
  isDestroyed: () => false,
  isLoading: () => false,
  executeJavaScriptInIsolatedWorld: vi.fn(async () => ({
   url: source,
   title: '脱敏课程目录',
   login: 'unknown',
   issue: null,
   courses: [],
   chapters: [{
    title: '视频 外部来源', url: chapter, kind: 'video', locked: false, completion: 'unknown',
    target: {selector: '.chapter_item', text: '视频 外部来源', index: 0, frameUrl: chapter},
   }],
   activeChapter: null,
   completion: 'unknown',
   media: null,
  })),
 }) as unknown as WebContents

 const pageCheck = await new PlatformAdapter('chaoxing').checkPage(contents)
 expect(pageCheck).toMatchObject({
  chapterCandidates: 1,
  usableChapters: 0,
  courseChecked: false,
  chapterAddress: {rejectedChapterUrls: 0, rejectedFrameUrls: 1, rejectedCourseUrls: 0, noTarget: 0},
  finding: 'chapter-address',
 })
 const error = await new PlatformAdapter('chaoxing').chapters(contents, course).then(() => null, (reason: unknown) => reason)
 expect(error).toBeInstanceOf(Error)
 expect((error as Error).message).toContain('地址或来源页面无法安全关联')
 expect((error as Error).message).toContain('地址不可用 0 · 来源页面不符 1 · 课程标识不符 0')
})

it('counts an invalid chapter address before checking its source frame', async () => {
 const source = 'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=202'
 const frame = {
  url: source,
  detached: false,
  framesInSubtree: [] as WebFrameMain[],
 } as unknown as WebFrameMain & { framesInSubtree: WebFrameMain[] }
 frame.framesInSubtree = [frame]
 const contents = Object.assign(new EventEmitter(), {
  mainFrame: frame,
  isDestroyed: () => false,
  isLoading: () => false,
  executeJavaScriptInIsolatedWorld: vi.fn(async () => ({
   url: source,
   title: '测试页面',
   login: 'unknown',
   issue: null,
   courses: [],
   chapters: [{
    title: '外站章节', url: 'https://example.org/chapter', kind: 'video', locked: false, completion: 'unknown',
    target: {selector: '.chapter_item', text: '外站章节', index: 0, frameUrl: 'https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101'},
   }],
   activeChapter: null,
   completion: 'unknown',
   media: null,
  })),
 }) as unknown as WebContents

 const pageCheck = await new PlatformAdapter('chaoxing').checkPage(contents)
 expect(pageCheck).toMatchObject({
  chapterCandidates: 1,
  usableChapters: 0,
  chapterAddress: {rejectedChapterUrls: 1, rejectedFrameUrls: 0, rejectedCourseUrls: 0, noTarget: 0},
  finding: 'chapter-address',
 })
 const error = await new PlatformAdapter('chaoxing').chapters(contents, course).then(() => null, (reason: unknown) => reason)
 expect(error).toBeInstanceOf(Error)
 expect((error as Error).message).toContain('地址不可用 1 · 来源页面不符 0 · 课程标识不符 0')
})

it('counts only chapters matching the selected course as usable', async () => {
 const source = 'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&enc=synthetic-context'
 const otherChapter = 'https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=202&knowledgeid=301'
 const selectedCourse = {...course, url:'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101'}
 const frame = {url:source,detached:false,framesInSubtree:[] as WebFrameMain[]} as unknown as WebFrameMain & {framesInSubtree:WebFrameMain[]}
 frame.framesInSubtree=[frame]
 const candidate={url:source,title:'测试页面',login:'unknown' as const,issue:null,courses:[],chapters:[{
  title:'视频 外课程',url:otherChapter,completion:'unknown' as const,locked:false,kind:'video' as const,
  target:{selector:'.chapter_item',text:'视频 外课程',index:0,frameUrl:source},
 }],activeChapter:null,completion:'unknown' as const,media:null}
 const contents=Object.assign(new EventEmitter(),{mainFrame:frame,isDestroyed:()=>false,isLoading:()=>false,executeJavaScriptInIsolatedWorld:vi.fn(async()=>candidate)}) as unknown as WebContents
 const adapter=new PlatformAdapter('chaoxing')

 const pageCheck=await adapter.checkPage(contents,selectedCourse)
 expect(pageCheck).toMatchObject({chapterCandidates:1,usableChapters:0,courseChecked:true,chapterAddress:{rejectedChapterUrls:0,rejectedFrameUrls:0,rejectedCourseUrls:1,noTarget:0},finding:'chapter-address'})
 await expect(adapter.chapters(contents,selectedCourse)).rejects.toThrow('地址不可用 0 · 来源页面不符 0 · 课程标识不符 1')
 expect(JSON.stringify(pageCheck)).not.toMatch(/courseid=|knowledgeid=|synthetic-context/)
})

it('keeps signed context out of identities while counting all twelve chapters as usable', async () => {
 const jwt='abcdefghijklmnop.qrstuvwxyzabcdef.ghijklmnopqrstuv'
 document.body.innerHTML='<ul id="chapter-tree">'+Array.from({length:12},(_,index)=>`<li id="cur${301+index}" data-knowledgeid="${301+index}"><a href="https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=${301+index}&enc=${jwt}"><span class="chapter_title">视频 第${index+1}节</span></a></li>`).join('')+'</ul>'
 const frame = {
  url: location.href,
  detached: false,
  framesInSubtree: [] as WebFrameMain[],
 } as unknown as WebFrameMain & { framesInSubtree: WebFrameMain[] }
 frame.framesInSubtree = [frame]
 const contents = Object.assign(new EventEmitter(), {
  mainFrame: frame,
  isDestroyed: () => false,
  isLoading: () => false,
  executeJavaScriptInIsolatedWorld: vi.fn(async () => probeDocument(recipes.chaoxing)),
 }) as unknown as WebContents

 const pageCheck = await new PlatformAdapter('chaoxing').checkPage(contents)
 expect(pageCheck).toMatchObject({chapterCandidates:12,usableChapters:12,courseChecked:false,chapterAddress:{rejectedChapterUrls:0,rejectedFrameUrls:0,rejectedCourseUrls:0,noTarget:0},finding:null})
 expect(JSON.stringify(pageCheck)).not.toContain(jwt)
})
