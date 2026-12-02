import { BrowserWindow, WebContentsView, session, type Session, type WebContents } from 'electron'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Account, Course, Task, Chapter, PlatformId, RuntimeInfo, Bounds, Observation } from '../shared/contracts'
import { platformOf } from '../shared/platforms'
import { chapterIdentityUrl, isAllowedUrl, isAuthenticationUrl, isDirectoryCourse, courseIdentityUrl, coursePageIdentity, partitionFor, safeUrl } from './core/security'
import type { PlaybackRuntime } from './core/engine'
import type { PageCheckReport } from '../shared/page-check'
import { PageActionTimeoutError, PlatformAdapter, type PlaybackFrame } from './adapters/adapter'
import { blockedNavigationMessage, pageLoadFailure, courseHttpsRetry, courseDestinationIssue, type NavigationStage } from './core/navigation'
import { ManualPlaybackRequired } from './core/playback'
interface ManualPlayback { chapterId: string; revision: number; target: PlaybackFrame; ready: boolean; waiting?: AbortController }
interface Entry { view: WebContentsView; accountId: string; platform: PlatformId; taskId: string|null; generation: number; documentRevision:number; mode:'browse'|'task'; visible:boolean; allowedToPlay:boolean; expectedUrl:string; navigationChanged:boolean; browsingCourseId?:string; manualPlayback?:ManualPlayback }
interface NavigationAttempt {entry:Entry;generation:number;controller:AbortController;source:string;loginPage:boolean;blocker?:string;secureRetry?:string;started?:boolean;committedUrl?:string;finished?:boolean;mainFrameNavigation?:number;committedNavigation?:number}
class NavigationTimeoutError extends Error {constructor(){super('平台页面加载超时，请检查网络或稍后重试。')}}
const abortedLoadCompletionWaitMs=5000
function navigationUrl(raw:string):string|null {try{return new URL(raw).href}catch{return null}}
export class BrowserRuntime implements PlaybackRuntime {
 private entries=new Map<PlatformId,Entry>();private sessions=new Map<string,Session>();private downloadHandlers=new Map<string,(event:Electron.Event)=>void>();private popups=new Map<string,Set<BrowserWindow>>();private displayed:PlatformId|null=null;private lastBounds:Bounds|null=null
 // Retain at most one directory document per platform, in its account session.
 // Course signatures are read from that DOM for each switch and never cached here.
 private directories=new Map<PlatformId,Entry>()
 private navigationIssues=new WeakMap<WebContents,{pending?:NavigationAttempt}>()
 constructor(private window: BrowserWindow, private account:(id:string)=>Account, private changed:()=>void, private warn:(message:string)=>void, private fixtureSetup?: (ses:Session,account:Account)=>void){}
 adapter(platform:PlatformId):PlatformAdapter {return new PlatformAdapter(platform)}
 getSession(account:Account):Session {
  let ses=this.sessions.get(account.id);if(ses)return ses
  ses=session.fromPartition(partitionFor(account.platform,account.id),{cache:true});this.sessions.set(account.id,ses)
  ses.setPermissionCheckHandler(()=>false);ses.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false))
  const onDownload=(event:Electron.Event)=>{event.preventDefault();this.warn('首版不支持资料下载，请使用系统浏览器下载。')}
  this.downloadHandlers.set(account.id,onDownload);ses.on('will-download',onDownload)
  ses.webRequest.onBeforeRequest((details,callback)=>{
   if(details.resourceType==='media'){
    const entry=this.entries.get(account.platform)
    if(!entry||entry.accountId!==account.id||entry.mode!=='task'){callback({cancel:true});return}
   }
   callback({})
  })
  this.fixtureSetup?.(ses,account);return ses
 }
 private guard(contents:WebContents,account:Account,isPopup=false):void {
  const issues:{pending?:NavigationAttempt}={};this.navigationIssues.set(contents,issues)
  const block=(event:Electron.Event,url:string,isMainFrame:boolean,stage:NavigationStage)=>{if(!isAllowedUrl(account.platform,url)){
   event.preventDefault();const attempt=issues.pending
   if(isMainFrame&&stage==='redirect'&&attempt){const retry=courseHttpsRetry(account.platform,attempt.source,url);if(retry){attempt.secureRetry=retry;return}}
   const loginPage=attempt?.loginPage??(account.platform==='chaoxing'&&/^https:\/\/passport2\.chaoxing\.com\/login(?:[?#]|$)/.test(contents.getURL()))
   const message=blockedNavigationMessage(account.platform,url,isMainFrame,stage,loginPage)
   if(isMainFrame&&attempt)attempt.blocker=message;this.warn(message)
  }}
  contents.on('will-frame-navigate',event=>{if(event.isMainFrame)this.cancelNavigation(contents,true);block(event,event.url,event.isMainFrame,'navigate')})
  contents.on('will-navigate',(event,url)=>{this.cancelNavigation(contents,true);block(event,url,true,'navigate')})
  contents.on('will-redirect',event=>block(event,event.url,event.isMainFrame,'redirect'))
  contents.on('did-fail-load',(_event,code,_description,_url,isMainFrame)=>{if(isMainFrame&&code!==-3)this.warn(issues.pending?.blocker??pageLoadFailure({errno:code}))})
  contents.once('destroyed',()=>this.cancelNavigation(contents))
  contents.on('render-process-gone',()=>this.cancelNavigation(contents))
  contents.setWindowOpenHandler(({url})=>{
   if(!isAllowedUrl(account.platform,url)){this.warn(blockedNavigationMessage(account.platform,url,true,'new-window',false));return {action:'deny'}}
   // Only browsing/login can open a controlled authentication window.
   const entry=this.entries.get(account.platform)
   if(contents.isDestroyed()||!entry||entry.accountId!==account.id||(!isPopup&&entry.view.webContents!==contents)){return {action:'deny'}}
   if(isPopup||entry.mode==='task'){this.warn('学习任务请求新窗口，请暂停任务后在工作台人工处理。');return {action:'deny'}}
   // A directory course is a normal course page, not an authentication popup.
   // Keep it in the scheduled account's view; never persist the signed address.
   if(!isAuthenticationUrl(account.platform,url)){
    void this.browsePage(entry,url).catch(error=>this.warn(error instanceof Error?error.message:'课程入口未能加载，请返回“我学的课”后重试。'));return {action:'deny'}
   }
   const existingPopup=[...(this.popups.get(account.id)??[])].find(w=>!w.isDestroyed());if(existingPopup){existingPopup.show();existingPopup.focus();void existingPopup.loadURL(url).catch(()=>this.warn('登录窗口加载失败，请检查网络。'));return {action:'deny'}}
   const popup=new BrowserWindow({width:960,height:740,parent:this.window,show:false,autoHideMenuBar:true,webPreferences:{session:this.getSession(account),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,preload:join(__dirname,'../preload/platform.js')}})
   const set=this.popups.get(account.id)??new Set<BrowserWindow>();set.add(popup);this.popups.set(account.id,set)
   this.guard(popup.webContents,account,true);popup.webContents.setAudioMuted(true)
   popup.on('closed',()=>set.delete(popup));popup.once('ready-to-show',()=>popup.show());void popup.loadURL(url).catch(()=>this.warn('登录窗口加载失败，请检查网络。'));return {action:'deny'}
  })
  contents.on('will-attach-webview',event=>event.preventDefault())
  contents.on('dom-ready',()=>{
   const entry=this.entries.get(account.platform);const enabled=!isPopup&&entry?.view.webContents===contents&&entry.allowedToPlay
   contents.send('campus:media-policy',!!enabled)
  })
 }
 private create(account:Account,mode:'browse'|'task',task?:Task):Entry {
  this.close(account.platform)
  for(const [id,popups] of this.popups)if(this.account(id).platform===account.platform){for(const popup of popups)popup.destroy();this.popups.delete(id)}
  return this.createView(account,mode,task)
 }
 private createView(account:Account,mode:'browse'|'task',task?:Task):Entry {
  const view=new WebContentsView({webPreferences:{session:this.getSession(account),preload:join(__dirname,'../preload/platform.js'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,backgroundThrottling:true,allowRunningInsecureContent:false}})
  const entry:Entry={view,accountId:account.id,platform:account.platform,taskId:task?.id??null,generation:task?.generation??0,documentRevision:0,mode,visible:false,allowedToPlay:false,expectedUrl:'',navigationChanged:false}
  this.entries.set(account.platform,entry);this.window.contentView.addChildView(view);view.setVisible(false);view.setBounds({x:0,y:0,width:1000,height:650});view.webContents.setAudioMuted(true);this.guard(view.webContents,account)
  view.webContents.on('did-start-navigation',(_event,_url,_inPlace,isMainFrame)=>{entry.documentRevision++;this.clearManualPlayback(entry);if(isMainFrame)entry.browsingCourseId=undefined})
  view.webContents.on('did-navigate',(_event,url)=>{entry.browsingCourseId=undefined;if(entry.mode==='task'&&entry.expectedUrl&&url!==entry.expectedUrl)entry.navigationChanged=true;this.changed()})
  view.webContents.on('did-navigate-in-page',(_event,url,isMainFrame)=>{entry.documentRevision++;this.clearManualPlayback(entry);if(isMainFrame){entry.browsingCourseId=undefined;if(entry.mode==='task'&&entry.expectedUrl&&url!==entry.expectedUrl)entry.navigationChanged=true}this.changed()})
  view.webContents.on('render-process-gone',()=>{this.clearManualPlayback(entry);entry.allowedToPlay=false;this.warn('平台页面进程已退出，对应任务将在状态检查时暂停。');this.changed()})
  view.webContents.once('destroyed',()=>this.clearManualPlayback(entry))
  view.webContents.on('unresponsive',()=>this.warn('平台页面暂时无响应，任务将停止自动推进。'))
  if(mode==='browse'&&this.displayed===account.platform&&this.lastBounds)this.show(account.platform,this.lastBounds)
  this.changed();return entry
 }
 private ownsNavigation(attempt:NavigationAttempt):boolean {
  const entry=attempt.entry,contents=entry.view.webContents
  return this.entries.get(entry.platform)===entry&&entry.generation===attempt.generation&&!contents.isDestroyed()&&!attempt.controller.signal.aborted&&this.navigationIssues.get(contents)?.pending===attempt
 }
 private assertNavigation(attempt:NavigationAttempt):void {if(!this.ownsNavigation(attempt))throw new Error('页面操作已取消。')}
 private releaseNavigation(attempt:NavigationAttempt):void {attempt.source='';attempt.secureRetry=undefined;attempt.blocker=undefined;attempt.controller.abort()}
 private cancelNavigation(contents:WebContents,stop=false):void {
  const issues=this.navigationIssues.get(contents),attempt=issues?.pending;if(!attempt)return
  const shouldStop=stop&&this.ownsNavigation(attempt)
  if(issues)issues.pending=undefined;this.releaseNavigation(attempt)
  if(shouldStop)contents.stop()
 }
 private async loadNavigation(attempt:NavigationAttempt,url:string):Promise<void>{
  this.assertNavigation(attempt)
  const entry=attempt.entry,contents=entry.view.webContents,signal=attempt.controller.signal
  let timer:ReturnType<typeof setTimeout>|undefined,completionTimer:ReturnType<typeof setTimeout>|undefined,abort:()=>void=()=>{}
  let complete:()=>void=()=>{}
  const observedUrls=new Set<string>(),initialUrl=navigationUrl(url)
  if(initialUrl)observedUrls.add(initialUrl)
  attempt.started=false;attempt.committedUrl=undefined;attempt.finished=false;attempt.mainFrameNavigation=0;attempt.committedNavigation=undefined
  const onStart=(_event:Electron.Event,target:string,_inPlace:boolean,isMainFrame:boolean)=>{
   if(!isMainFrame)return
   const targetUrl=navigationUrl(target)
   if(!targetUrl||!observedUrls.has(targetUrl))return
   attempt.started=true;attempt.mainFrameNavigation=(attempt.mainFrameNavigation??0)+1
   attempt.committedUrl=undefined;attempt.committedNavigation=undefined;attempt.finished=false
  }
  const onRedirect=(_event:Electron.Event,target:string,_inPlace:boolean,isMainFrame:boolean)=>{
   if(!isMainFrame||!attempt.started||!isAllowedUrl(entry.platform,target))return
   const targetUrl=navigationUrl(target);if(targetUrl)observedUrls.add(targetUrl)
  }
  const onNavigate=(_event:Electron.Event,target:string)=>{
   const targetUrl=navigationUrl(target)
   if(attempt.started&&targetUrl&&observedUrls.has(targetUrl)&&isAllowedUrl(entry.platform,targetUrl)){
    attempt.committedUrl=targetUrl;attempt.committedNavigation=attempt.mainFrameNavigation;attempt.finished=false
   }
  }
  const onFinish=()=>{
   const current=navigationUrl(contents.getURL())
   if(attempt.started&&attempt.committedUrl&&attempt.committedNavigation===attempt.mainFrameNavigation&&current===attempt.committedUrl&&isAllowedUrl(entry.platform,current)){
    attempt.finished=true;complete()
   }
  }
  try{
   const waitComplete=new Promise<void>(resolve=>{complete=resolve})
   contents.on('did-start-navigation',onStart)
   contents.on('will-redirect',onRedirect)
   contents.on('did-navigate',onNavigate)
   contents.on('did-finish-load',onFinish)
   const cancelled=new Promise<never>((_resolve,reject)=>{abort=()=>reject(new Error('页面操作已取消。'));signal.addEventListener('abort',abort,{once:true})})
   const timedOut=new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>{
    if(!this.ownsNavigation(attempt)){reject(new Error('页面操作已取消。'));return}
    // Promise.race alone does not stop Chromium. Revoke the signed retry before
    // stopping only this attempt's still-current navigation.
    attempt.source='';attempt.secureRetry=undefined;reject(new NavigationTimeoutError());contents.stop()
   },30000)})
   try{await Promise.race([contents.loadURL(url),cancelled,timedOut])}
   catch(error){
    const code=typeof error==='object'&&error!==null&&'errno' in error&&typeof error.errno==='number'?error.errno:undefined
     if(code===-3&&!signal.aborted&&!attempt.blocker&&!attempt.secureRetry&&attempt.committedUrl){
     if(!attempt.finished)await Promise.race([waitComplete,cancelled,timedOut,new Promise<void>(resolve=>{completionTimer=setTimeout(resolve,abortedLoadCompletionWaitMs)})])
     this.assertNavigation(attempt)
     const current=navigationUrl(contents.getURL())
     if(attempt.finished&&!attempt.blocker&&attempt.committedUrl&&attempt.committedNavigation===attempt.mainFrameNavigation&&current===attempt.committedUrl&&current!==null&&isAllowedUrl(entry.platform,current))return
     }
    throw error
   }
   this.assertNavigation(attempt)
  }finally{
   if(timer)clearTimeout(timer);if(completionTimer)clearTimeout(completionTimer);signal.removeEventListener('abort',abort)
   contents.removeListener('did-start-navigation',onStart);contents.removeListener('will-redirect',onRedirect);contents.removeListener('did-navigate',onNavigate);contents.removeListener('did-finish-load',onFinish)
  }
 }
 private async load(entry:Entry,url:string):Promise<number>{
  if(!isAllowedUrl(entry.platform,url))throw new Error('课程地址不在该平台允许的范围内。')
  const contents=entry.view.webContents,issues=this.navigationIssues.get(contents)
  this.cancelNavigation(contents)
  const attempt:NavigationAttempt={entry,generation:entry.generation,controller:new AbortController(),source:url,loginPage:entry.platform==='chaoxing'&&/^https:\/\/passport2\.chaoxing\.com\/login(?:[?#]|$)/.test(url)}
  if(issues)issues.pending=attempt
  try{
   try{await this.loadNavigation(attempt,url)}catch(error){
    this.assertNavigation(attempt)
    const retry=attempt.secureRetry
    if(!retry)throw error instanceof NavigationTimeoutError?error:new Error(attempt.blocker??pageLoadFailure(error))
    // A single HTTPS attempt in the same account session. Further redirects
    // cannot schedule another retry; signed addresses remain local to this load.
    attempt.source='';attempt.secureRetry=undefined;attempt.blocker=undefined
    try{await this.loadNavigation(attempt,retry)}catch(error){this.assertNavigation(attempt);throw error instanceof NavigationTimeoutError?error:new Error(attempt.blocker??pageLoadFailure(error))}
   }
   this.assertNavigation(attempt)
   return entry.documentRevision
  }finally{if(issues?.pending===attempt)issues.pending=undefined;this.releaseNavigation(attempt)}
 }
 async browse(account:Account,url=platformOf(account.platform).home):Promise<void>{
  const existing=this.entries.get(account.platform)
  if(existing?.mode==='task')throw new Error('该平台正在保留学习任务。请先暂停或取消任务，再浏览其他账号或课程。')
  const entry=existing?.accountId===account.id?existing:this.create(account,'browse')
  this.closeDirectory(account.platform)
  entry.browsingCourseId=undefined
  await this.load(entry,url);this.changed()
 }
 courseIsOpen(accountId:string,courseId:string):boolean {
  const entry=this.entries.get(this.account(accountId).platform)
  return !!entry&&entry.accountId===accountId&&entry.mode==='browse'&&entry.browsingCourseId===courseId&&!entry.view.webContents.isDestroyed()
 }
 courseReadRevision(accountId:string,course:Course):number|null {
  const entry=this.entries.get(this.account(accountId).platform)
  return course.accountId===accountId&&course.platform===entry?.platform&&entry.accountId===accountId&&entry.mode==='browse'&&entry.browsingCourseId===course.id&&this.showsCourse(entry,course)?entry.documentRevision:null
 }
 // The main page must identify the course; an allowed frame showing another
 // course blocks the match instead of mixing two courses.
 private showsCourse(entry:Entry,course:Course):boolean {
  const contents=entry.view.webContents
  if(contents.isDestroyed()||coursePageIdentity(entry.platform,course.url,contents.getURL())!=='same')return false
  return !contents.mainFrame.framesInSubtree.some(frame=>!frame.detached&&coursePageIdentity(entry.platform,course.url,frame.url)==='different')
 }
 // Platform links and in-course tabs replace the main document and clear the
 // binding. Rebind only to the current page, without reloading the course entry.
 restoreCourseBinding(account:Account,course:Course):boolean {
  const entry=this.entries.get(account.platform)
  if(course.accountId!==account.id||course.platform!==account.platform||!entry||entry.accountId!==account.id||entry.mode!=='browse'||!this.showsCourse(entry,course))return false
  entry.browsingCourseId=course.id;this.changed();return true
 }
 async browseCourse(account:Account,course:Course):Promise<void>{
  if(course.accountId!==account.id||course.platform!==account.platform)throw new Error('课程不属于所选账号，请刷新后重试。')
  const current=this.entries.get(account.platform)
  if(current?.mode==='task')throw new Error('请先暂停该平台任务，再打开课程。')
  if(this.courseIsOpen(account.id,course.id))return
  this.contentsForOrCreate(account,course)
  const entry=this.entries.get(account.platform)!,directory=this.directories.get(account.platform)
  const source=isDirectoryCourse(account.platform,course.url)&&directory?.accountId===account.id?directory:entry
  const contents=source.view.webContents,sourceUrl=contents.getURL(),sourceRevision=source.documentRevision,entryRevision=entry.documentRevision
  const url=await this.adapter(account.platform).resolveCourseUrl(contents,course)
  if(this.entries.get(account.platform)!==entry||!this.ownsEntry(source)||contents.isDestroyed()||source.documentRevision!==sourceRevision||contents.getURL()!==sourceUrl||entry.documentRevision!==entryRevision)throw new Error('账号页面已改变，请重试。')
  await this.browsePage(entry,url,course.id)
 }
 private ownsEntry(entry:Entry):boolean{return this.entries.get(entry.platform)===entry||this.directories.get(entry.platform)===entry}
 private async browsePage(current:Entry,url:string,courseId?:string):Promise<void>{
  if(this.entries.get(current.platform)!==current||current.view.webContents.isDestroyed())throw new Error('页面操作已取消。')
  let entry=current
  if(isDirectoryCourse(current.platform,url)){
   if(!courseIdentityUrl(current.platform,url)||!new URL(url).searchParams.get('ckenc'))throw new Error('课程缺少当前目录的临时入口，请返回“我学的课”刷新后重试。')
   if(!this.directories.has(current.platform)){
    this.directories.set(current.platform,current);current.visible=false;current.view.setVisible(false)
    entry=this.createView(this.account(current.accountId),'browse')
   }
  }
  entry.browsingCourseId=undefined
  const loadedRevision=await this.load(entry,url),contents=entry.view.webContents
  if(this.entries.get(entry.platform)!==entry||contents.isDestroyed()||entry.documentRevision!==loadedRevision)throw new Error('账号页面已改变，请重试。')
  const issue=courseDestinationIssue(entry.platform,url,contents.getURL())
  if(issue){this.restoreDirectory(entry.platform);throw new Error(issue)}
  entry.browsingCourseId=courseId;this.changed()
 }
 private destroyEntry(entry:Entry):void{
  this.clearManualPlayback(entry)
  this.cancelNavigation(entry.view.webContents)
  try{this.window.contentView.removeChildView(entry.view)}catch{}
  if(!entry.view.webContents.isDestroyed())entry.view.webContents.close({waitForBeforeUnload:false})
 }
 private invalidateTimedOutAction(entry:Entry):void{
  if(this.entries.get(entry.platform)===entry)this.close(entry.platform)
  else if(!entry.view.webContents.isDestroyed())this.destroyEntry(entry)
 }
 private closeDirectory(platform:PlatformId):void{
  const directory=this.directories.get(platform);if(!directory)return
  this.directories.delete(platform);this.destroyEntry(directory)
 }
 private restoreDirectory(platform:PlatformId):boolean{
  const directory=this.directories.get(platform),current=this.entries.get(platform)
  if(!directory||directory.view.webContents.isDestroyed()||directory.accountId!==current?.accountId)return false
  this.directories.delete(platform);this.entries.set(platform,directory)
  if(current)this.destroyEntry(current)
  if(this.displayed===platform&&this.lastBounds)this.show(platform,this.lastBounds)
  this.changed();return true
 }
 private contentsForOrCreate(account:Account,course:Course):WebContents {
  const entry=this.entries.get(account.platform)
  if(entry?.accountId===account.id&&!entry.view.webContents.isDestroyed())return entry.view.webContents
  if(isDirectoryCourse(account.platform,course.url))throw new Error('请先打开此账号，在学习通“课程 → 我学的课”刷新后重试。')
  return this.create(account,'browse').view.webContents
 }
 async open(task:Task,chapter:Chapter,allowFreshQueuedPage=false):Promise<void>{
  const account=this.account(task.accountId);const previous=this.entries.get(task.platform)
  const sameTaskPage=Boolean(previous?.taskId===task.id&&previous.accountId===task.accountId&&!previous.view.webContents.isDestroyed())
  const boundBrowsePage=Boolean(previous?.mode==='browse'&&previous.accountId===task.accountId&&previous.browsingCourseId===task.courseId&&!previous.view.webContents.isDestroyed())
  const canReplaceOtherAccount=Boolean(previous&&previous.accountId!==account.id)
  const canStartFreshQueuedTask=allowFreshQueuedPage&&task.chapterIndex===0
  if(chapter.target&&!canReplaceOtherAccount&&!canStartFreshQueuedTask&&(!previous||(!sameTaskPage&&!boundBrowsePage)))throw new Error('请先打开这门课程并重新读取章节，再恢复任务。')
  let entry:Entry
  if(sameTaskPage){
   this.clearManualPlayback(previous!)
   entry=previous!;entry.generation=task.generation;entry.expectedUrl='';entry.navigationChanged=false
   this.permitMedia(entry,false)
  }else if(boundBrowsePage){
   entry=previous!;entry.mode='task';entry.taskId=task.id;entry.generation=task.generation;entry.expectedUrl='';entry.navigationChanged=false;entry.browsingCourseId=undefined
   this.permitMedia(entry,false)
   this.closeDirectory(task.platform)
  }else{
   entry=this.create(account,'task',task)
  }
  const contents=entry.view.webContents;const adapter=this.adapter(task.platform)
  const courseUrl=chapter.target?.frameUrl??chapter.url
  let directPage=false
  if(chapter.target){
   directPage=chapterIdentityUrl(task.platform,contents.getURL())===chapterIdentityUrl(task.platform,chapter.url)
   const targetFrames=contents.mainFrame.framesInSubtree.filter(frame=>!frame.detached&&isAllowedUrl(task.platform,frame.url)&&chapterIdentityUrl(task.platform,frame.url)===chapter.target?.frameUrl)
   if(!targetFrames.length&&!directPage){
    if(!canReplaceOtherAccount&&!canStartFreshQueuedTask&&!sameTaskPage&&!boundBrowsePage)throw new Error('章节所在课程页面已变化，请先打开这门课程并重新读取章节。')
    await this.load(entry,courseUrl)
   }
   if(targetFrames.length>1)throw new Error('章节来源页面不唯一，请重新读取章节后重试。')
  }else if(contents.getURL()!==courseUrl)await this.load(entry,courseUrl)
  if(this.entries.get(task.platform)!==entry||entry.generation!==task.generation)return
  if(chapter.target){
   const target=chapter.target,readRevision=entry.documentRevision,probes=await adapter.read(contents)
   if(this.entries.get(task.platform)!==entry||entry.generation!==task.generation||contents.isDestroyed())return
   if(entry.documentRevision!==readRevision)throw new Error('课程页面在读取期间已变化，请重新核对后重试。')
   const issue=probes.find(p=>p.issue)?.issue;if(issue)throw new Error(issue)
   // The current frame, control and destination must all identify one chapter;
   // a stable title or index does not authorize a cached URL after link drift.
   const matches=probes.flatMap(p=>p.chapters).filter(c=>chapterIdentityUrl(task.platform,c.url)===chapter.url&&c.target?.selector===target.selector&&c.target?.text===target.text&&c.target?.index===target.index&&(directPage||chapterIdentityUrl(task.platform,c.target.frameUrl)===target.frameUrl))
   if(matches.length!==1)throw new Error('章节目录发生变化，无法确认目标，请重新读取课程。')
   const item=matches[0]
   if(item.locked)throw new Error('下一章节尚未解锁，请先在平台处理。')
   if(item.kind==='manual')throw new Error('当前章节需要人工处理，请先在平台处理，再重新读取章节。')
   const direct=directPage||Boolean(item.target&&chapterIdentityUrl(task.platform,item.url)!==chapterIdentityUrl(task.platform,item.target.frameUrl))
   if(direct){if(!isAllowedUrl(task.platform,item.url))throw new Error('章节目标不在平台允许范围内，请在平台页面手动打开。');if(chapterIdentityUrl(task.platform,contents.getURL())!==chapterIdentityUrl(task.platform,item.url))await this.load(entry,item.url)}
   else {
    try{await adapter.openChapter(contents,{...chapter,target:item.target})}
    catch(error){if(error instanceof PageActionTimeoutError){this.invalidateTimedOutAction(entry);throw new Error('章节页面响应超时，任务页面已失效；重新打开课程并读取章节后重试。')}throw error}
    await new Promise(resolve=>setTimeout(resolve,1200))
   }
  }
  if(this.entries.get(task.platform)!==entry||entry.generation!==task.generation)return
  entry.expectedUrl=contents.getURL();entry.navigationChanged=false
  // Allow bounded DOM/player initialization without refreshing or falsifying visibility.
  for(const delay of [0,400,800,1600,2400]){
   if(delay)await new Promise(resolve=>setTimeout(resolve,delay))
   if(this.entries.get(task.platform)!==entry||entry.generation!==task.generation||contents.isDestroyed())return
   const observation=await adapter.observation(contents,task)
   if(observation.issue||observation.state!=='unknown')break
  }
  if(this.displayed===task.platform&&this.lastBounds)this.show(task.platform,this.lastBounds)
  this.changed()
 }
 async play(task:Task):Promise<void>{
  const e=this.forTask(task),contents=e.view.webContents,revision=e.documentRevision
  const ownsTask=()=>this.entries.get(task.platform)===e&&e.generation===task.generation&&!contents.isDestroyed()
  const sameDocument=()=>!e.navigationChanged&&e.documentRevision===revision&&contents.getURL()===e.expectedUrl
  const verify=()=>{
   if(!ownsTask())throw new Error('任务已被取消或替换。')
   if(!sameDocument())throw new Error('播放器页面在启动前已变化，请重新核对。')
  }
  verify()
  let target:PlaybackFrame|undefined
  try{
   await this.adapter(task.platform).play(contents,task,owner=>{verify();target=owner;this.permitMedia(e,true,owner.frame===contents.mainFrame)})
   verify()
  }catch(error){
   if(error instanceof PageActionTimeoutError){this.invalidateTimedOutAction(e);throw new Error('播放器页面响应超时，任务页面已失效；重新打开课程并确认状态后重试。')}
   if(ownsTask()){
    this.permitMedia(e,false)
    if(error instanceof ManualPlaybackRequired&&target&&sameDocument())e.manualPlayback={chapterId:task.chapters[task.chapterIndex].id,revision,target,ready:false}
   }
   throw error
  }
 }
 private permitMedia(entry:Entry,allowed:boolean,allowMainFrame=allowed):void{
  entry.allowedToPlay=allowed
  const contents=entry.view.webContents
  if(contents.isDestroyed())return
  if(!allowed)contents.setAudioMuted(true)
  try{if(contents.mainFrame&&!contents.mainFrame.detached)contents.send('campus:media-policy',allowMainFrame)}catch(error){if(allowed)throw error}
 }
 private clearManualPlayback(entry:Entry,retainOffer=false):void{
  const offer=entry.manualPlayback
  if(!offer||(!offer.waiting&&retainOffer))return
  if(!retainOffer)entry.manualPlayback=undefined
  if(offer.waiting){offer.waiting.abort(new Error(retainOffer?'平台原页已隐藏，已停止等待。':'平台原页或任务已变化，已停止等待。'));this.permitMedia(entry,false)}
  this.changed()
 }
 async pause(task:Task,offerManualPlay=false):Promise<void>{
  const e=this.entries.get(task.platform);if(!e||e.taskId!==task.id)return
  const offer=offerManualPlay?e.manualPlayback:undefined
  if(!offer)this.clearManualPlayback(e)
  e.generation=task.generation;this.permitMedia(e,false)
  const contents=e.view.webContents
  await this.adapter(task.platform).pause(contents,offer?.target.frame)
  if(offer&&e.manualPlayback===offer&&this.entries.get(task.platform)===e&&!contents.isDestroyed()&&e.documentRevision===offer.revision&&e.generation===task.generation&&!e.navigationChanged&&contents.getURL()===e.expectedUrl){
   offer.ready=true;this.changed()
  }
 }
 async waitForManualPlay(task:Task,waitMs=30_000):Promise<Observation>{
  const entry=this.forTask(task),contents=entry.view.webContents,offer=entry.manualPlayback
  if(!offer?.ready||offer.waiting||offer.chapterId!==task.chapters[task.chapterIndex]?.id)throw new Error('当前页面不能准备手动播放，请先确认恢复。')
  const ownsTask=()=>this.entries.get(task.platform)===entry&&entry.accountId===task.accountId&&entry.generation===task.generation&&!contents.isDestroyed()
  const verify=()=>{
   if(!ownsTask()||entry.manualPlayback!==offer||entry.documentRevision!==offer.revision||entry.navigationChanged||contents.getURL()!==entry.expectedUrl)throw new Error('原页或任务已变化，请先确认恢复。')
   if(!entry.visible||this.displayed!==task.platform||this.window.isMinimized()||!this.window.isVisible())throw new Error('请在学习工作台保持当前平台原页可见。')
  }
  verify()
  const waiting=new AbortController(),timeout=AbortSignal.timeout(waitMs),signal=AbortSignal.any([waiting.signal,timeout])
  offer.waiting=waiting
  const adapter=this.adapter(task.platform)
  const read=async()=>{
   signal.throwIfAborted();verify()
   let onAbort:()=>void=()=>{}
   const aborted=new Promise<never>((_,reject)=>{onAbort=()=>reject(signal.reason);signal.addEventListener('abort',onAbort,{once:true})})
   try{
    const observation=await Promise.race([adapter.manualObservation(contents,task,offer.target),aborted])
    signal.throwIfAborted();verify();return observation
   }finally{signal.removeEventListener('abort',onAbort)}
  }
  let granted=false,accepted=false
  try {
   let previous=await read()
   if(previous.state!=='paused')throw new Error('播放器当前未处于可确认的暂停状态，请在原页核对。')
   // Only the native page starts playback. Keep the queue stopped while observing it.
   granted=true;this.permitMedia(entry,true,offer.target.frame===contents.mainFrame);this.changed()
   for (;;) {
    await delay(750,undefined,{signal})
    const observed=await read(),elapsed=observed.observedMonotonicAt-previous.observedMonotonicAt,progress=observed.currentTime-previous.currentTime
    if(previous.state==='playing'&&observed.state==='playing'&&elapsed>0&&elapsed<=4000&&progress>0.04&&progress*1000<=elapsed*1.5+500){
     accepted=true;entry.manualPlayback=undefined;this.changed();return observed
    }
    previous=observed
   }
  }catch(error){
   if(waiting.signal.aborted)throw waiting.signal.reason
   if(timeout.aborted)throw new Error('未检测到原页播放，请准备后再次点击视频的播放按钮。')
   this.clearManualPlayback(entry)
   throw error
  }finally{
   if(!accepted&&ownsTask()&&granted){
    this.permitMedia(entry,false)
    // The preload controls the top document. Stop any nested player as well.
    await adapter.pause(contents,offer.target.frame).catch(()=>{if(ownsTask())this.close(task.platform,task.id)})
   }
   offer.waiting=undefined;this.changed()
  }
 }
 async observe(task:Task):Promise<Observation>{
  const e=this.forTask(task);if(e.navigationChanged)throw new Error('课程页面已被手动切换。')
  const revision=e.documentRevision,result=await this.adapter(task.platform).observation(e.view.webContents,task)
  if(this.entries.get(task.platform)!==e||e.view.webContents.isDestroyed()||e.generation!==task.generation)throw new Error('页面操作已取消。')
  if(e.navigationChanged||e.documentRevision!==revision)throw new Error('课程页面在读取期间已变化，请重新核对后重试。')
  return result
 }
 private forTask(task:Task):Entry{const e=this.entries.get(task.platform);if(!e||e.taskId!==task.id||e.accountId!==task.accountId||e.view.webContents.isDestroyed())throw new Error('任务页面已经关闭。');return e}
 contentsFor(accountId:string):WebContents {const e=[...this.entries.values()].find(entry=>entry.accountId===accountId);if(!e||e.view.webContents.isDestroyed())throw new Error('请先在学习工作台打开这个账号。');return e.view.webContents}
 async checkPage(platform:PlatformId,accountId:string,courses:Course[]=[]):Promise<Pick<PageCheckReport,'mode'|'courseBound'|'matchingCourses'|'result'>>{
  const entry=this.entries.get(platform)
  if(!entry||entry.accountId!==accountId||this.displayed!==platform||entry.view.webContents.isDestroyed())throw new Error('工作台页面已切换，请打开要检查的页面。')
  const contents=entry.view.webContents,revision=entry.documentRevision,generation=entry.generation
  const matching=courses.filter(course=>course.accountId===accountId&&course.platform===platform&&this.showsCourse(entry,course))
  const selected=entry.browsingCourseId?matching.find(course=>course.id===entry.browsingCourseId):undefined
  const course=selected??(matching.length===1?matching[0]:undefined)
  const result=await this.adapter(platform).checkPage(contents,course)
  if(this.entries.get(platform)!==entry||this.displayed!==platform||contents.isDestroyed())throw new Error('工作台页面已切换，请打开要检查的页面。')
  const changed=entry.documentRevision!==revision||entry.generation!==generation||result.status==='changed'
  return {mode:entry.mode,courseBound:!changed&&(entry.mode==='task'||Boolean(selected)),matchingCourses:changed?0:matching.length,result:changed?{status:'changed',frames:null}:result}
 }
 show(platform:PlatformId,bounds:Bounds):void{
  const [width,height]=this.window.getContentSize();const clamped={x:Math.max(0,bounds.x),y:Math.max(0,bounds.y),width:Math.max(1,Math.min(bounds.width,width-bounds.x)),height:Math.max(1,Math.min(bounds.height,height-bounds.y))}
  this.displayed=platform;this.lastBounds=clamped
  for(const [p,e]of this.entries){e.visible=p===platform&&!this.window.isMinimized()&&this.window.isVisible();if(e.visible)e.view.setBounds(clamped);else this.clearManualPlayback(e,true);e.view.setVisible(e.visible)}
 }
 hide():void{this.displayed=null;this.windowHidden()}
 windowHidden():void{for(const e of this.entries.values()){e.visible=false;this.clearManualPlayback(e,true);e.view.setVisible(false)}}
 windowShown():void{if(this.displayed&&this.lastBounds)this.show(this.displayed,this.lastBounds)}
 setAudio(muteAll:boolean,audible:PlatformId):void{for(const e of this.entries.values())if(!e.view.webContents.isDestroyed())e.view.webContents.setAudioMuted(muteAll||e.platform!==audible||!e.allowedToPlay||Boolean(e.manualPlayback))}
 async navigate(platform:PlatformId,action:'back'|'reload'|'home'):Promise<void>{
  const e=this.entries.get(platform);if(!e)throw new Error('请先打开账号或课程。');if(e.mode==='task')throw new Error('请先暂停任务，避免导航导致章节混淆。')
  this.cancelNavigation(e.view.webContents,true)
  e.browsingCourseId=undefined
  if(action==='home'){this.closeDirectory(platform);await this.load(e,platformOf(platform).courses)}
  else if(action==='reload')e.view.webContents.reload()
  else if(e.view.webContents.navigationHistory.canGoBack())e.view.webContents.navigationHistory.goBack()
  else this.restoreDirectory(platform)
 }
 close(platform:PlatformId,taskId?:string):void{
  const e=this.entries.get(platform);if(taskId&&e?.taskId!==taskId)return
  this.entries.delete(platform);if(e)this.destroyEntry(e)
  this.closeDirectory(platform)
  this.changed()
 }
 async clearAccount(account:Account):Promise<void>{
  const e=this.entries.get(account.platform);if(e?.accountId===account.id)this.close(account.platform)
  for(const popup of this.popups.get(account.id)??[])popup.destroy();this.popups.delete(account.id)
  const ses=this.sessions.get(account.id);if(!ses)return
  try{
   await ses.closeAllConnections()
   await ses.clearStorageData();await ses.clearCache();await ses.clearAuthCache()
  }finally{
   ses.webRequest.onBeforeRequest(null);ses.setPermissionCheckHandler(null);ses.setPermissionRequestHandler(null)
   const onDownload=this.downloadHandlers.get(account.id);if(onDownload)ses.off('will-download',onDownload)
   this.downloadHandlers.delete(account.id);if(this.sessions.get(account.id)===ses)this.sessions.delete(account.id)
  }
 }
 info():RuntimeInfo[]{return [...this.entries.values()].map(e=>{const url=e.view.webContents.isDestroyed()?'':e.view.webContents.getURL();return {platform:e.platform,taskId:e.taskId,accountId:e.accountId,mode:e.mode,visible:e.visible,url:safeUrl(url),title:platformOf(e.platform).name,loginPending:e.platform==='chaoxing'&&/^https:\/\/passport2\.chaoxing\.com\/login(?:[?#]|$)/.test(url),manualPlayback:e.manualPlayback?.ready?(e.allowedToPlay?'waiting':'available'):undefined}})}
 async guardBrowsing():Promise<void>{await Promise.all([...this.entries.values(),...this.directories.values()].filter(e=>!e.allowedToPlay&&!e.view.webContents.isDestroyed()).map(e=>this.adapter(e.platform).pause(e.view.webContents).catch(()=>{})))}
 closeAll():void{for(const p of [...this.entries.keys()])this.close(p);for(const popups of this.popups.values())for(const p of popups)p.destroy();this.popups.clear()}
}
