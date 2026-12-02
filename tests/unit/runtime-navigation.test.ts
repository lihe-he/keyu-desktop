import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { session, WebContentsView, BrowserWindow, type Session } from 'electron'
import { BrowserRuntime } from '../../src/main/runtime'
import { PlatformAdapter } from '../../src/main/adapters/adapter'
import type { Account, Course, PlatformId } from '../../src/shared/contracts'

vi.mock('electron',()=>({BrowserWindow:vi.fn(),WebContentsView:vi.fn(),session:{fromPartition:vi.fn()}}))

const signedEntry='https://v24.chaoxing.com/courselist/opencoursenewfy?role=3&courseId=101&clazzId=201&cpi=301&ckenc=synthetic-signature'
const legacyEntry='http://mooc1.chaoxing.com/visit/stucoursemiddle?courseid=101&clazzid=201&cpi=301&ckenc=synthetic-hop'
const otherPage='https://i.chaoxing.com/space/index'
const coursePage='https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=101&clazzid=201&cpi=301'
interface PendingLoad {url:string;resolve:()=>void;reject:(error:unknown)=>void;stopped:boolean;failed:boolean}

class FakeContents extends EventEmitter {
 url='';destroyed=false;loads:PendingLoad[]=[];active?:PendingLoad;mainFrame={framesInSubtree:[] as {url:string;detached?:boolean}[]}
 setAudioMuted=vi.fn();send=vi.fn();setWindowOpenHandler=vi.fn();reload=vi.fn()
 navigationHistory={canGoBack:()=>true,goBack:vi.fn()}
 getURL(){return this.url}
 isDestroyed(){return this.destroyed}
 loadURL=vi.fn((url:string)=>new Promise<void>((resolve,reject)=>{
  const pending={url,resolve,reject,stopped:false,failed:false};this.loads.push(pending);this.active=pending
  this.emit('did-start-navigation',{url,isMainFrame:true,isSameDocument:false},url,false,true)
 }))
 stop=vi.fn(()=>{if(this.active){this.active.stopped=true;this.active.reject({errno:-3})}})
 close=vi.fn(()=>{this.destroyed=true;this.active?.reject({errno:-3});this.emit('destroyed')})
 commit(index:number,url?:string){const pending=this.loads[index];if(this.active===pending&&!pending.stopped){this.url=url??pending.url;this.emit('did-navigate',{},this.url,200,'OK')}}
 complete(index:number){const pending=this.loads[index];if(this.active===pending&&!pending.stopped)this.emit('did-finish-load')}
 finish(index:number,url?:string){const pending=this.loads[index];if(this.active===pending&&!pending.stopped&&!pending.failed){this.commit(index,url);this.complete(index)}pending.resolve()}
 fail(index:number,errno=-3){const pending=this.loads[index];pending.failed=true;this.emit('did-fail-load',{},errno,'synthetic failure',pending.url,true);pending.reject({errno})}
 redirect(url:string,isMainFrame=true){const event={url,isMainFrame,preventDefault:vi.fn()};this.emit('will-redirect',event,url,false,isMainFrame);return event}
 requestNavigation(url:string,isMainFrame=true){const event={url,isMainFrame,preventDefault:vi.fn()};this.emit('will-frame-navigate',event);return event}
}
class FakePopup extends EventEmitter {
 webContents=new FakeContents();show=vi.fn();focus=vi.fn()
 isDestroyed(){return this.webContents.isDestroyed()}
 loadURL(url:string){return this.webContents.loadURL(url)}
 destroy(){this.webContents.close();this.emit('closed')}
}

const accounts:Account[]=[
 {id:'account-a',platform:'chaoxing',label:'合成导航账号 A',createdAt:0,loginStatus:'unknown'},
 {id:'account-b',platform:'chaoxing',label:'合成导航账号 B',createdAt:0,loginStatus:'unknown'},
 {id:'account-mooc',platform:'icourse',label:'合成 MOOC 账号',createdAt:0,loginStatus:'unknown'},
 {id:'account-zhihuishu',platform:'zhihuishu',label:'合成智慧树账号',createdAt:0,loginStatus:'unknown'}
]
let runtime:BrowserRuntime,warn=vi.fn<(message:string)=>void>(),popups:FakePopup[]
const resultOf=(promise:Promise<void>)=>promise.then(()=>null,error=>error as Error)
const contentsFor=(account=accounts[0])=>runtime.contentsFor(account.id) as unknown as FakeContents
async function flush(){for(let n=0;n<8;n++)await Promise.resolve()}

beforeEach(()=>{
 vi.useFakeTimers();vi.clearAllMocks()
 popups=[]
 vi.mocked(BrowserWindow).mockImplementation(function(){const popup=new FakePopup();popups.push(popup);return popup as unknown as BrowserWindow})
 vi.mocked(session.fromPartition).mockImplementation(()=>Object.assign(new EventEmitter(),{setPermissionCheckHandler:vi.fn(),setPermissionRequestHandler:vi.fn(),webRequest:{onBeforeRequest:vi.fn()},closeAllConnections:vi.fn(async()=>{}),clearStorageData:vi.fn(async()=>{}),clearCache:vi.fn(async()=>{}),clearAuthCache:vi.fn(async()=>{})}) as unknown as Session)
 vi.mocked(WebContentsView).mockImplementation(function(){return {webContents:new FakeContents(),setVisible:vi.fn(),setBounds:vi.fn()} as unknown as WebContentsView})
 const window={contentView:{addChildView:vi.fn(),removeChildView:vi.fn()}} as unknown as BrowserWindow
 warn=vi.fn<(message:string)=>void>();runtime=new BrowserRuntime(window,id=>accounts.find(a=>a.id===id)!,vi.fn(),warn)
})
afterEach(()=>{runtime.closeAll();vi.restoreAllMocks();vi.useRealTimers()})

describe('navigation ownership and bounded HTTPS recovery',()=>{
 it('does not create a persistent session when clearing an unopened account',async()=>{
  await runtime.clearAccount(accounts[1])
  expect(session.fromPartition).not.toHaveBeenCalled()
 })

 it('closes session connections before clearing data and releases session references',async()=>{
  const order:string[]=[]
  const ses=Object.assign(new EventEmitter(),{
   setPermissionCheckHandler:vi.fn(),setPermissionRequestHandler:vi.fn(),
   webRequest:{onBeforeRequest:vi.fn()},
   closeAllConnections:vi.fn(async()=>{order.push('connections')}),
   clearStorageData:vi.fn(async()=>{order.push('storage')}),
   clearCache:vi.fn(async()=>{order.push('cache')}),
   clearAuthCache:vi.fn(async()=>{order.push('auth')})
  }) as unknown as Session
  vi.mocked(session.fromPartition).mockReturnValueOnce(ses)
  const off=vi.spyOn(ses,'off')
  ;(runtime as any).getSession(accounts[0])
  await runtime.clearAccount(accounts[0])
  expect(order).toEqual(['connections','storage','cache','auth'])
  expect((runtime as any).sessions.size).toBe(0)
  expect((runtime as any).downloadHandlers.size).toBe(0)
  expect(ses.webRequest.onBeforeRequest).toHaveBeenLastCalledWith(null)
  expect(off).toHaveBeenCalledWith('will-download',expect.any(Function))
 })

 it('resolves an opened page without re-reading its account from storage',async()=>{
  const opening=runtime.browse(accounts[0],otherPage),contents=contentsFor()
  contents.finish(0);await opening
  const lookup=vi.spyOn(runtime as any,'account').mockImplementation(()=>{throw new Error('unexpected account storage lookup')})
  expect(runtime.contentsFor(accounts[0].id)).toBe(contents)
  expect(lookup).not.toHaveBeenCalled()
 })

 it('stops its timed-out request so a late completion cannot replace the page',async()=>{
  const result=resultOf(runtime.browse(accounts[0],signedEntry)),contents=contentsFor()
  await vi.advanceTimersByTimeAsync(30000)
  expect((await result)?.message).toContain('超时');expect(contents.stop).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
  contents.finish(0)
  expect(contents.getURL()).toBe('');expect(contents.loadURL).toHaveBeenCalledTimes(1)
  contents.redirect(legacyEntry)
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('主页面 · 服务端重定向'))
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/synthetic-signature|synthetic-hop|ckenc/)
 })

 it('cancels an earlier request without letting its timeout stop a newer request in the same view',async()=>{
  const first=resultOf(runtime.browse(accounts[0],signedEntry)),contents=contentsFor()
  let firstError:Error|null|undefined;void first.then(error=>{firstError=error})
  await vi.advanceTimersByTimeAsync(5000)
  const next=resultOf(runtime.browse(accounts[0],otherPage));await flush()
  expect(firstError?.message).toContain('取消')
  await vi.advanceTimersByTimeAsync(25000)
  expect(contents.stop).not.toHaveBeenCalled()
  contents.finish(1);expect(await next).toBeNull();expect(contents.getURL()).toBe(otherPage)
  expect(vi.getTimerCount()).toBe(0)
  contents.finish(0);expect(contents.getURL()).toBe(otherPage)
 })

 it.each(['close','replace-account'] as const)('reports cancellation when %s interrupts the HTTPS retry',async action=>{
  const result=resultOf(runtime.browse(accounts[0],signedEntry)),contents=contentsFor()
  expect(contents.redirect(legacyEntry).preventDefault).toHaveBeenCalledTimes(1)
  contents.fail(0);await flush();expect(contents.loadURL).toHaveBeenCalledTimes(2)
  let replacement:Promise<Error|null>|undefined
  if(action==='close')runtime.close('chaoxing')
  else replacement=resultOf(runtime.browse(accounts[1],otherPage))
  await flush();expect((await result)?.message).toContain('取消')
  if(replacement){const next=contentsFor(accounts[1]);next.finish(0);expect(await replacement).toBeNull();expect(next.stop).not.toHaveBeenCalled()}
  expect(warn).not.toHaveBeenCalled()
 })

 it('keeps a new same-account request independent of a cancelled HTTPS retry',async()=>{
  const first=resultOf(runtime.browse(accounts[0],signedEntry)),contents=contentsFor()
  contents.redirect(legacyEntry);contents.fail(0);await flush()
  const next=resultOf(runtime.browse(accounts[0],otherPage));await flush()
  contents.fail(1);await flush();expect((await first)?.message).toContain('取消')
  expect(contents.stop).not.toHaveBeenCalled();expect(contents.loadURL).toHaveBeenCalledTimes(3)
  contents.finish(2);expect(await next).toBeNull();expect(contents.getURL()).toBe(otherPage)
 })

 it('releases signed retry eligibility when the page initiates an unrelated main-frame navigation',async()=>{
  const result=resultOf(runtime.browse(accounts[0],signedEntry)),contents=contentsFor()
  let error:Error|null|undefined;void result.then(value=>{error=value})
  contents.requestNavigation(otherPage)
  contents.redirect(legacyEntry);contents.fail(0);await flush()
  expect(error?.message).toContain('取消');expect(contents.loadURL).toHaveBeenCalledTimes(1)
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('主页面 · 服务端重定向'))
 })

 it.each(['reload','back'] as const)('cancels the old attempt before the workbench requests %s',async action=>{
  const result=resultOf(runtime.browse(accounts[0],signedEntry)),contents=contentsFor()
  let error:Error|null|undefined;void result.then(value=>{error=value})
  await runtime.navigate('chaoxing',action);await flush()
  expect(error?.message).toContain('取消');expect(contents.stop).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
  contents.redirect(legacyEntry);expect(contents.loadURL).toHaveBeenCalledTimes(1)
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('主页面 · 服务端重定向'))
 })

 it('does not let a child-frame redirect cancel or retry the main-frame request',async()=>{
  const result=resultOf(runtime.browse(accounts[0],signedEntry)),contents=contentsFor()
  const event=contents.redirect(legacyEntry,false);expect(event.preventDefault).toHaveBeenCalledTimes(1)
  contents.finish(0);expect(await result).toBeNull();expect(contents.loadURL).toHaveBeenCalledTimes(1)
  expect(contents.stop).not.toHaveBeenCalled();expect(warn).toHaveBeenCalledWith(expect.stringContaining('嵌套页面 · 服务端重定向'))
 })

 it('still allows only one HTTPS retry and returns the actual repeated HTTP blocker',async()=>{
  const result=resultOf(runtime.browse(accounts[0],signedEntry)),contents=contentsFor()
  contents.redirect(legacyEntry);contents.fail(0);await flush()
  expect(contents.loadURL).toHaveBeenNthCalledWith(2,legacyEntry.replace('http:','https:'))
  contents.redirect(legacyEntry);contents.fail(1);await flush()
  expect((await result)?.message).toContain('主页面 · 服务端重定向')
  expect(contents.loadURL).toHaveBeenCalledTimes(2);expect(contents.stop).not.toHaveBeenCalled()
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/synthetic-signature|synthetic-hop|ckenc/)
 })
})

describe('aborted load completion belongs to the current main document',()=>{
 const account=accounts[2],entry='https://www.icourse163.org/',destination='https://www.icourse163.org/channel/2001.htm'

 it.each(['before','after'] as const)('accepts an allowed committed main document that finishes %s a loadURL abort',async order=>{
  const result=resultOf(runtime.browse(account,entry)),contents=contentsFor(account)
  contents.redirect(destination)
  contents.commit(0,destination)
  if(order==='before')contents.complete(0)
  contents.fail(0);await flush()
  if(order==='after')contents.complete(0)
  expect(await result).toBeNull();expect(contents.getURL()).toBe(destination)
  expect(contents.loadURL).toHaveBeenCalledTimes(1);expect(contents.stop).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
 })

 it('does not reject a successful main document for a later child-frame abort',async()=>{
  const result=resultOf(runtime.browse(account,entry)),contents=contentsFor(account)
  contents.finish(0);expect(await result).toBeNull()
  contents.emit('did-fail-load',{},-3,'synthetic child failure','https://www.icourse163.org/frame',false)
  expect(warn).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0)
 })

 it.each([-3,-105])('does not accept main-document error %s without a committed document',async errno=>{
  const result=resultOf(runtime.browse(account,entry)),contents=contentsFor(account)
  contents.fail(0,errno)
  expect((await result)?.message).toContain(`错误代码 ${errno}`)
  expect(vi.getTimerCount()).toBe(0)
 })

 it('does not accept a non-abort load error even after commit and finish',async()=>{
  const result=resultOf(runtime.browse(account,entry)),contents=contentsFor(account)
  contents.commit(0,destination);contents.complete(0);contents.fail(0,-105)
  expect((await result)?.message).toContain('错误代码 -105');expect(vi.getTimerCount()).toBe(0)
 })

 it('fails within a bounded wait when an aborted committed document never finishes',async()=>{
  const result=resultOf(runtime.browse(account,entry)),contents=contentsFor(account)
  contents.redirect(destination)
  contents.commit(0,destination);contents.fail(0);await flush()
  await vi.advanceTimersByTimeAsync(5000)
  expect((await result)?.message).toContain('错误代码 -3');expect(vi.getTimerCount()).toBe(0)
 })

 it.each(['close','reload','replacement'] as const)('returns cancellation immediately when %s interrupts an abort-completion wait',async action=>{
  const result=resultOf(runtime.browse(account,entry)),contents=contentsFor(account)
  contents.redirect(destination)
  contents.commit(0,destination);contents.fail(0);await flush()
  let settled:Error|null|undefined;void result.then(error=>{settled=error})
  let replacement:Promise<void>|undefined
  if(action==='close')runtime.close(account.platform)
  else if(action==='reload')await runtime.navigate(account.platform,'reload')
  else replacement=runtime.browse(account,destination)
  await flush();expect(settled?.message).toContain('取消')
  if(replacement){contents.finish(1);await replacement}
  expect(vi.getTimerCount()).toBe(0)
 })

 it('does not recover a blocked redirect from an earlier committed document',async()=>{
  const result=resultOf(runtime.browse(account,entry)),contents=contentsFor(account)
  contents.redirect(destination)
  contents.commit(0,destination)
  contents.fail(0);await flush()
  expect(contents.redirect('http://www.icourse163.org/').preventDefault).toHaveBeenCalledTimes(1)
  contents.complete(0)
  expect((await result)?.message).toContain('HTTP');expect(vi.getTimerCount()).toBe(0)
 })

 it('does not reuse an earlier finish after a later main document starts',async()=>{
  const result=resultOf(runtime.browse(account,entry)),contents=contentsFor(account)
  contents.redirect(destination)
  contents.commit(0,destination);contents.complete(0)
  contents.emit('did-start-navigation',{},destination,false,true)
  contents.fail(0)
  expect((await result)?.message).toContain('错误代码 -3');expect(vi.getTimerCount()).toBe(0)
 })

 it('does not recover after the completed document URL changes without another finish',async()=>{
  const result=resultOf(runtime.browse(account,entry)),contents=contentsFor(account)
  contents.redirect(destination)
  contents.commit(0,destination);contents.complete(0)
  contents.url='https://www.icourse163.org/channel/2002.htm';contents.fail(0)
  expect((await result)?.message).toContain('错误代码 -3');expect(vi.getTimerCount()).toBe(0)
 })

 it('does not reuse an unrelated allowed page after the requested load aborts',async()=>{
  const result=resultOf(runtime.browse(account,entry)),contents=contentsFor(account)
  contents.emit('did-start-navigation',{},'https://www.icourse163.org/channel/2002.htm',false,true)
  contents.commit(0,'https://www.icourse163.org/channel/2002.htm')
  contents.fail(0,-3);await flush()
  expect((await result)?.message).toContain('错误代码 -3');expect(vi.getTimerCount()).toBe(0)
 })
})

describe('course entry document ownership',()=>{
 const course:Course={id:'synthetic-course',accountId:accounts[0].id,platform:'chaoxing',title:'合成课程入口',url:signedEntry.replace('&ckenc=synthetic-signature',''),updatedAt:0,completion:'unknown'}
 it.each([true,false])('rejects an entry read before a reload in the %s main-frame flag',async isMainFrame=>{
  const starting=runtime.browse(accounts[0],otherPage),contents=contentsFor();contents.finish(0);await starting
  let completeEntry!:(value:string)=>void
  vi.spyOn(PlatformAdapter.prototype,'resolveCourseUrl').mockReturnValueOnce(new Promise(resolve=>{completeEntry=resolve}))
  const result=resultOf(runtime.browseCourse(accounts[0],course))
  contents.emit('did-start-navigation',{url:otherPage,isMainFrame,isSameDocument:false},otherPage,false,isMainFrame)
  completeEntry(signedEntry);await flush()
  if(contents.loads.length>1)contents.finish(1)
  expect((await result)?.message).toContain('改变')
  expect(contents.loadURL).toHaveBeenCalledTimes(1);expect(runtime.courseIsOpen(accounts[0].id,course.id)).toBe(false)
 })

 it('accepts a current directory entry and records only its own completed course',async()=>{
  const starting=runtime.browse(accounts[0],otherPage),contents=contentsFor();contents.finish(0);await starting
  vi.spyOn(PlatformAdapter.prototype,'resolveCourseUrl').mockResolvedValueOnce(signedEntry)
  const result=resultOf(runtime.browseCourse(accounts[0],course));await flush();contentsFor().finish(0,coursePage)
  expect(await result).toBeNull();expect(runtime.courseIsOpen(accounts[0].id,course.id)).toBe(true)
  expect(contents.isDestroyed()).toBe(false);expect(contents.loadURL).toHaveBeenCalledTimes(1)
 })

 it('releases the old course binding after the main page changes its route without reloading',async()=>{
  const starting=runtime.browse(accounts[0],otherPage),contents=contentsFor();contents.finish(0);await starting
  vi.spyOn(PlatformAdapter.prototype,'resolveCourseUrl').mockResolvedValueOnce(signedEntry)
  const opening=resultOf(runtime.browseCourse(accounts[0],course));await flush();const opened=contentsFor();opened.finish(0,coursePage);expect(await opening).toBeNull()
  const anotherCourse=signedEntry.replace('courseId=101','courseId=102')
  opened.url=anotherCourse;opened.emit('did-navigate-in-page',{},anotherCourse,true)
  expect(runtime.courseIsOpen(accounts[0].id,course.id)).toBe(false)
 })

 it('restores a cleared binding from the same current course page without reloading',async()=>{
  const starting=runtime.browse(accounts[0],otherPage),directory=contentsFor();directory.finish(0);await starting
  vi.spyOn(PlatformAdapter.prototype,'resolveCourseUrl').mockResolvedValueOnce(signedEntry)
  const opening=resultOf(runtime.browseCourse(accounts[0],course));await flush();const opened=contentsFor();opened.finish(0,coursePage);expect(await opening).toBeNull()
  const chapterTab='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/stu?courseid=101&clazzid=201&cpi=301&enc=synthetic-context&pageHeader=1'
  opened.emit('did-start-navigation',{},chapterTab,false,true);opened.url=chapterTab;opened.emit('did-navigate',{},chapterTab,200,'OK')
  opened.mainFrame.framesInSubtree=[{url:chapterTab},{url:'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&clazzid=201&cpi=301&stuenc=synthetic-context'},{url:'https://mooc1-2.chaoxing.com/ananas/modules/video/index.html?v=1'}]
  expect(runtime.courseIsOpen(accounts[0].id,course.id)).toBe(false)
  expect(runtime.restoreCourseBinding(accounts[0],course)).toBe(true)
  expect(runtime.courseIsOpen(accounts[0].id,course.id)).toBe(true)
  expect(opened.loadURL).toHaveBeenCalledTimes(1);expect(directory.loadURL).toHaveBeenCalledTimes(1)
  opened.emit('did-navigate',{},otherPage,200,'OK')
  expect(runtime.courseIsOpen(accounts[0].id,course.id)).toBe(false)
 })

 it('restores a v24 binding when current chapter pages omit optional cpi',async()=>{
  const starting=runtime.browse(accounts[0],otherPage),directory=contentsFor();directory.finish(0);await starting
  vi.spyOn(PlatformAdapter.prototype,'resolveCourseUrl').mockResolvedValueOnce(signedEntry)
  const opening=resultOf(runtime.browseCourse(accounts[0],course));await flush();const opened=contentsFor();opened.finish(0,coursePage);expect(await opening).toBeNull()
  const chapterTab='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/stu?courseid=101&clazzid=201&enc=synthetic-context&pageHeader=1'
  const chapterFrame='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&clazzid=201&enc=synthetic-context'
  opened.emit('did-start-navigation',{},chapterTab,false,true);opened.url=chapterTab;opened.emit('did-navigate',{},chapterTab,200,'OK')
  opened.mainFrame.framesInSubtree=[{url:chapterTab},{url:chapterFrame}]
  expect(runtime.restoreCourseBinding(accounts[0],course)).toBe(true)
  expect(runtime.courseReadRevision(accounts[0].id,course)).not.toBeNull()
 })

 it.each([
  ['another course page',[coursePage.replace('courseid=101','courseid=102')]],
  ['a frame from another course',[coursePage,'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=102&clazzid=201&cpi=301']],
  ['repeated course identifiers',[coursePage.replace('courseid=101','courseid=101&courseId=101')]],
  ['an unidentified main page',[otherPage,coursePage]]
 ])('does not restore a cleared binding from %s',async(_name,frames)=>{
  const starting=runtime.browse(accounts[0],otherPage),directory=contentsFor();directory.finish(0);await starting
  vi.spyOn(PlatformAdapter.prototype,'resolveCourseUrl').mockResolvedValueOnce(signedEntry)
  const opening=resultOf(runtime.browseCourse(accounts[0],course));await flush();const opened=contentsFor();opened.finish(0,coursePage);expect(await opening).toBeNull()
  opened.url=frames[0];opened.mainFrame.framesInSubtree=frames.map(url=>({url}))
  opened.emit('did-navigate-in-page',{},frames[0],true)
  expect(runtime.restoreCourseBinding(accounts[0],course)).toBe(false)
  expect(runtime.courseIsOpen(accounts[0].id,course.id)).toBe(false)
  expect(opened.loadURL).toHaveBeenCalledTimes(1)
 })

 it('does not restore a course binding for another account or course owner',async()=>{
  const starting=runtime.browse(accounts[0],otherPage),directory=contentsFor();directory.finish(0);await starting
  vi.spyOn(PlatformAdapter.prototype,'resolveCourseUrl').mockResolvedValueOnce(signedEntry)
  const opening=resultOf(runtime.browseCourse(accounts[0],course));await flush();const opened=contentsFor();opened.finish(0,coursePage);expect(await opening).toBeNull()
  opened.mainFrame.framesInSubtree=[{url:coursePage}];opened.emit('did-navigate-in-page',{},coursePage,true)
  const otherOwner:Course={...course,accountId:accounts[1].id}
  expect(runtime.restoreCourseBinding(accounts[1],otherOwner)).toBe(false)
  expect(runtime.restoreCourseBinding(accounts[0],otherOwner)).toBe(false)
  expect(runtime.courseIsOpen(accounts[0].id,course.id)).toBe(false)
 })

 it('reads each signed course from the retained account directory and reuses only the course view',async()=>{
  const starting=runtime.browse(accounts[0],otherPage),directory=contentsFor();directory.finish(0);await starting
  const second:Course={...course,id:'synthetic-course-b',url:course.url.replace('courseId=101','courseId=102')},signedSecond=signedEntry.replace('courseId=101','courseId=102')
  const resolve=vi.spyOn(PlatformAdapter.prototype,'resolveCourseUrl').mockResolvedValueOnce(signedEntry).mockResolvedValueOnce(signedSecond).mockResolvedValueOnce(signedEntry.replace('synthetic-signature','synthetic-new-signature'))
  const first=resultOf(runtime.browseCourse(accounts[0],course));await flush();const opened=contentsFor();opened.finish(0,coursePage);expect(await first).toBeNull()
  const next=resultOf(runtime.browseCourse(accounts[0],second));await flush();opened.finish(1,coursePage.replace('courseid=101','courseid=102'));expect(await next).toBeNull()
  expect(resolve).toHaveBeenNthCalledWith(2,directory,second);expect(runtime.courseIsOpen(accounts[0].id,course.id)).toBe(false);expect(runtime.courseIsOpen(accounts[0].id,second.id)).toBe(true)
  const again=resultOf(runtime.browseCourse(accounts[0],course));await flush();opened.finish(2,coursePage);expect(await again).toBeNull()
  expect(resolve).toHaveBeenNthCalledWith(3,directory,course);expect(opened.loads[2].url).toContain('synthetic-new-signature')
  await runtime.browseCourse(accounts[0],course);expect(resolve).toHaveBeenCalledTimes(3)
  expect(contentsFor()).toBe(opened);expect(vi.mocked(WebContentsView)).toHaveBeenCalledTimes(2)
  runtime.close('chaoxing');expect(directory.isDestroyed()).toBe(true);expect(opened.isDestroyed()).toBe(true)
 })

 it.each(['directory-reload','course-navigation','account-replacement'] as const)('rejects a delayed second-course entry after %s',async change=>{
  const starting=runtime.browse(accounts[0],otherPage),directory=contentsFor();directory.finish(0);await starting
  const resolve=vi.spyOn(PlatformAdapter.prototype,'resolveCourseUrl').mockResolvedValueOnce(signedEntry)
  const first=resultOf(runtime.browseCourse(accounts[0],course));await flush();const opened=contentsFor();opened.finish(0,coursePage);expect(await first).toBeNull()
  let completeEntry!:(value:string)=>void
  resolve.mockReturnValueOnce(new Promise(done=>{completeEntry=done}))
  const second:Course={...course,id:'synthetic-course-b',url:course.url.replace('courseId=101','courseId=102')},result=resultOf(runtime.browseCourse(accounts[0],second))
  if(change==='directory-reload')directory.emit('did-start-navigation',{},otherPage,false,true)
  else if(change==='course-navigation')opened.emit('did-start-navigation',{},otherPage,false,true)
  else {const replacement=runtime.browse(accounts[1],otherPage);contentsFor(accounts[1]).finish(0);await replacement}
  completeEntry(signedEntry.replace('courseId=101','courseId=102'));await flush()
  expect((await result)?.message).toContain('改变');expect(opened.loadURL).toHaveBeenCalledTimes(1)
  expect(runtime.courseIsOpen(accounts[0].id,second.id)).toBe(false)
  if(change==='account-replacement'){expect(directory.isDestroyed()).toBe(true);expect(opened.isDestroyed()).toBe(true)}
 })

 it('returns to the retained directory when the first course page has no earlier history',async()=>{
  const starting=runtime.browse(accounts[0],otherPage),directory=contentsFor();directory.finish(0);await starting
  vi.spyOn(PlatformAdapter.prototype,'resolveCourseUrl').mockResolvedValueOnce(signedEntry)
  const result=resultOf(runtime.browseCourse(accounts[0],course));await flush();const opened=contentsFor();opened.finish(0,coursePage);expect(await result).toBeNull()
  opened.navigationHistory.canGoBack=()=>false;await runtime.navigate('chaoxing','back')
  expect(contentsFor()).toBe(directory);expect(opened.isDestroyed()).toBe(true);expect(runtime.courseIsOpen(accounts[0].id,course.id)).toBe(false)
 })
})

describe('course windows stay in the requesting account',()=>{
 const destinations:Record<PlatformId,string>={chaoxing:'https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=101',icourse:'https://www.icourse163.org/learn/COURSE-101',zhihuishu:'https://study.zhihuishu.com/learning/videoList?courseId=101'}
 it.each(['chaoxing','icourse','zhihuishu'] as const)('opens successive %s course windows in the account view',async platform=>{
  const account=accounts.find(a=>a.platform===platform)!,first=destinations[platform],second=first.replace('101','102')
  const starting=runtime.browse(account,first),contents=contentsFor(account);contents.finish(0);await starting
  const handler=contents.setWindowOpenHandler.mock.calls[0][0]
  expect(handler({url:first})).toEqual({action:'deny'});await flush()
  expect(contents.loads[1]?.url).toBe(first);contents.finish(1);await flush()
  expect(handler({url:second})).toEqual({action:'deny'});await flush()
  expect(contents.loads[2]?.url).toBe(second);contents.finish(2);await flush()
  expect(contents.getURL()).toBe(second);expect(popups).toHaveLength(0)
 })

 it('updates the reused authentication window to the newly requested login URL',async()=>{
  const starting=runtime.browse(accounts[0],otherPage),contents=contentsFor();contents.finish(0);await starting
  const handler=contents.setWindowOpenHandler.mock.calls[0][0],first='https://passport2.chaoxing.com/login?refer=first',second=first.replace('first','second')
  handler({url:first});popups[0].webContents.finish(0);await flush()
  handler({url:second});await flush()
  expect(popups).toHaveLength(1);expect(popups[0].webContents.loads[1]?.url).toBe(second)
  popups[0].webContents.finish(1);await flush();expect(popups[0].webContents.getURL()).toBe(second)
 })

 it('refuses an old account window after the platform switches accounts',async()=>{
  const starting=runtime.browse(accounts[0],otherPage),contents=contentsFor();contents.finish(0);await starting
  const handler=contents.setWindowOpenHandler.mock.calls[0][0]
  const replacement=runtime.browse(accounts[1],otherPage),next=contentsFor(accounts[1]);next.finish(0);await replacement
  expect(handler({url:destinations.chaoxing})).toEqual({action:'deny'});await flush()
  expect(popups).toHaveLength(0);expect(next.loadURL).toHaveBeenCalledTimes(1)
 })
})
