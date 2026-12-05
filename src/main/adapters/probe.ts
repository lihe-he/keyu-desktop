import type { PageProbe, Recipe, ProbeOperation, PageItem } from './types'
import type { PageTarget, Completion } from '../../shared/contracts'
// Self-contained: this function is serialized into sandboxed platform frames.
// It never reads cookies, storage, passwords, networking internals, or hidden API state.
export async function probeDocument(recipe: Recipe, operation: ProbeOperation='read', target?: PageTarget, expectedUrl?: string): Promise<PageProbe> {
 if(expectedUrl!==undefined&&location.href!==expectedUrl)throw new Error('播放器页面已变化，请重新核对。')
 const visible=(el: Element): boolean => { const box=el.getBoundingClientRect();const style=getComputedStyle(el);return box.width>0&&box.height>0&&style.display!=='none'&&style.visibility!=='hidden' }
 const text=(el: Element): string => ((el as HTMLElement).innerText||el.textContent||'').replace(/\s+/g,' ').trim().slice(0,180)
 const chapterTitle=(el:Element):string => {
  const owner=el.closest('.posCatalog_select')
  const nativeName=el.matches('.posCatalog_name')?el:owner?.querySelector(':scope > .posCatalog_name')
  const namedChild=nativeName??el.querySelector('.chapter_title,.chapter-name,.catalog_name,.catalogTitle,h3,h4')
  return (namedChild?.getAttribute('title')||el.getAttribute('title')||text(namedChild??el)).replace(/\s+/g,' ').trim().slice(0,180)
 }
 const completion=(el: Element,chapter?:Element): Completion => {
  const markers=[el,...Array.from(el.querySelectorAll('[title],[aria-label],.status,.state'))].filter(visible)
  const marker=markers.flatMap(e=>[e.getAttribute('title'),e.getAttribute('aria-label'),e!==el&&e.matches('.status,.state')?text(e):'']).filter(Boolean).join(' ')
  const complete=recipe.completedSelectors.some(selector=>[el,...Array.from(el.querySelectorAll(selector))].some(element=>{
   if(!visible(element)||!element.matches(selector))return false
   if(selector==='.icon_Completed'){
    const chapterRow=chapter?.closest('.posCatalog_select:has(> .posCatalog_name)')
    return !!chapterRow&&element.closest('.posCatalog_select')===chapterRow
   }
   return true
  }))||/已完成|学习完成|已学完/.test(marker)
  const incomplete=/未完成|未学习|学习中/.test(marker)
  if(incomplete)return complete?'unknown':'incomplete'
  return complete?'complete':'unknown'
 }
 const locked=(el: Element,context:Element=el): boolean => {
  const localText:string[]=[];let localRestriction=false
  const readLocal=(node:Node):void=>{
   if(node.nodeType===Node.TEXT_NODE){localText.push(node.textContent??'');return}
   if(!(node instanceof Element)||!visible(node))return
   if(node!==context&&node!==el&&!node.contains(el)&&recipe.chapterSelectors.some(s=>node.matches(s)))return
   const marker=[node.getAttribute('title'),node.getAttribute('aria-label')].filter(Boolean).join(' ')
   if(recipe.lockSelectors.some(s=>node.matches(s))||/未解锁|尚未开放|请先完成|前置任务/.test(marker))localRestriction=true
   for(const child of Array.from(node.childNodes))readLocal(child)
  }
  readLocal(context)
  if(localRestriction||/未解锁|尚未开放|请先完成|前置任务/.test(localText.join('').replace(/\s+/g,' ').trim().slice(0,180)))return true
  // An ancestor's own restriction applies to every child; a sibling's status does not.
  for(let ancestor:Element|null=el;ancestor;ancestor=ancestor.parentElement){
   const current=ancestor,marker=[current.getAttribute('title'),current.getAttribute('aria-label')].filter(Boolean).join(' ')
   if(recipe.lockSelectors.some(s=>current.matches(s))||/未解锁|尚未开放|请先完成|前置任务/.test(marker))return true
  }
  return false
 }
 const absolute=(raw: string|null): string => { if(!raw||/^(javascript:|#)/i.test(raw))return '';try{const u=new URL(raw,document.baseURI);return u.protocol==='https:'?u.href:''}catch{return ''} }
 const safeChapterHref=(raw:string):boolean=>{if(!raw)return true;try{return new URL(raw,document.baseURI).protocol==='https:'}catch{return false}}
 const chapterControls=()=>{
  const candidates=new Map<Element,{el:Element;selector:string;index:number}>()
  const groups=new Set(recipe.chapterGroupSelectors.flatMap(selector=>Array.from(document.querySelectorAll(selector))))
  for(const selector of recipe.chapterSelectors){const els=Array.from(document.querySelectorAll(selector)).filter(visible);for(let index=0;index<els.length;index++){
   const el=els[index],title=chapterTitle(el);if(!groups.has(el)&&title&&title.length<=160&&!candidates.has(el))candidates.set(el,{el,selector,index})
  }}
  const all=[...candidates.values()],parents=new Set<Element>()
  for(const c of all)for(let parent=c.el.parentElement;parent;parent=parent.parentElement)if(candidates.has(parent))parents.add(parent)
  const leaves=all.filter(c=>!parents.has(c.el))
  leaves.sort((a,b)=>a.el.compareDocumentPosition(b.el)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1)
  const seenLinks=new Set<Element>()
  const controls=leaves.flatMap(c=>{
   const link=c.el instanceof HTMLAnchorElement?c.el:c.el.querySelector('a[href]')??c.el.closest('a[href]')
   if(link&&seenLinks.has(link))return [];if(link)seenLinks.add(link)
   return [{...c,link}]
  })
  const counts=new Map<Element,number>()
  for(const c of controls)for(let parent:Element|null=c.el;parent;parent=parent.parentElement)if(candidates.has(parent))counts.set(parent,(counts.get(parent)??0)+1)
  return controls.map(c=>{
   // A single chapter may inherit its row's status; a group cannot identify one child.
   let context=c.el;const statusElements=[c.el,...(c.link?[c.link]:[])]
   for(let parent=c.el.parentElement;parent;parent=parent.parentElement)if(candidates.has(parent)&&counts.get(parent)===1){context=parent;statusElements.push(parent)}
   if(c.link?.contains(context))context=c.link
   return {...c,context,statusElements}
  })
 }
 if(operation==='pause')for(const v of Array.from(document.querySelectorAll('video,audio'))) (v as HTMLMediaElement).pause()
 if(operation==='click'){
  if(!target||!recipe.chapterSelectors.includes(target.selector))throw new Error('章节定位信息无效。')
  const control=chapterControls().find(c=>c.selector===target.selector&&c.index===target.index)
  if(!control||chapterTitle(control.el)!==target.text||locked(control.el,control.context)||/测验|考试|作业|答题/.test(chapterTitle(control.el)))throw new Error('章节内容或解锁状态已改变，请刷新。')
  const raw=control.link?.getAttribute('href')||''
  if(!safeChapterHref(raw))throw new Error('此章节需要在平台页面手动打开。')
  ;(control.el as HTMLElement).click()
 }
 const media=Array.from(document.querySelectorAll('video')).filter(visible) as HTMLVideoElement[]
 const password=Array.from(document.querySelectorAll('input[type="password"]')).some(visible)
 const loginForm=password||Array.from(document.querySelectorAll('form')).some(el=>visible(el)&&/扫码登录|验证码登录/.test(text(el)))
 const captcha=Array.from(document.querySelectorAll('[class*="captcha"],[id*="captcha"],.yidun_popup,.geetest_panel')).some(el=>visible(el)&&el.getBoundingClientRect().width>80&&el.getBoundingClientRect().height>50)
 const dialogs=Array.from(document.querySelectorAll('[role="dialog"],.modal,.dialog,.popup')).filter(visible)
 let issue: string|null=null
 if(captcha)issue='平台出现验证码，请在工作台人工完成。'
 else if(loginForm)issue='登录已失效或尚未登录，请先在平台页面登录。'
 else if(dialogs.some(el=>/答题|测验|人脸|身份验证|继续学习|确认学习/.test(text(el))))issue='平台需要人工答题、身份验证或确认，请在工作台处理。'
 const positiveLogin=recipe.loggedInSelectors.some(s=>Array.from(document.querySelectorAll(s)).some(visible))
 const courses: PageItem[]=[];const seen=new Set<string>()
 const personalPage=/我的课程|我学的课|我参与的|我的学习|共享课程|学分课程/.test((document.body?.innerText||'').slice(0,12000))||/studentcourse|mycourse|myCourse|home[.]htm|onlineweb.zhihuishu/.test(location.href)
 if(personalPage&&!loginForm)for(const selector of recipe.courseSelectors){for(const el of Array.from(document.querySelectorAll(selector)).filter(visible)){
  const a=el instanceof HTMLAnchorElement?el:el.querySelector('a[href]');const url=absolute(a?.getAttribute('href')||'');const title=text(el)
  if(!url||!title||title.length<2||seen.has(url)||!recipe.coursePatterns.some(p=>url.includes(p))||/SPOC|学校云|翻转课/i.test(title+' '+url))continue
  seen.add(url);courses.push({title,url,completion:completion(el),locked:false,kind:'unknown'})
 }}
 const controls=chapterControls(),chapters: PageItem[]=[]
 for(const {el,selector,index,link,context} of controls){
  const title=chapterTitle(el),url=absolute(link?.getAttribute('href')||'')||location.href
  chapters.push({title,url,completion:completion(context,el),locked:locked(el,context),kind:/作业|测验|考试|答题/.test(title)?'manual':/视频|播放/.test(title)||el.matches('.video-item,.videoItem')?'video':'unknown',target:{selector,text:title,index,frameUrl:location.href}})
 }
 const chapterNavigation=Array.from(document.querySelectorAll('a[title="章节"],li[dataname="zj"]')).filter(visible)
 const chapterIframes=Array.from(document.querySelectorAll('iframe[id^="frame_content"]'))
 const video=media.length===1?media[0]:null
 // Candidate active markers are accepted only on one recognized chapter control.
 const active=controls.filter(c=>recipe.activeChapterSelectors.some(s=>c.statusElements.some(el=>visible(el)&&el.matches(s))))
 if(active.length>1&&!issue)issue='页面存在多个当前章节标记，无法可靠确认所选章节。'
 const current=active.length===1?active[0]:null
 let manualPlaybackRequired=false
 if(operation==='play'){
  if(issue)throw new Error(issue)
  if(!video||video.ended||video.error)throw new Error('无法唯一定位可播放的视频，请在平台手动确认。')
  if(current&&(locked(current.el,current.context)||/作业|测验|考试|答题/.test(chapterTitle(current.el))))throw new Error('当前章节需要在平台人工处理。')
  if(expectedUrl!==undefined&&Boolean(target)!==Boolean(current))throw new Error('播放器所对应的章节已变化。')
  if(target&&(!current||target.frameUrl!==location.href||target.selector!==current.selector||target.index!==current.index||target.text!==chapterTitle(current.el)))throw new Error('播放器所对应的章节已变化。')
  try{await video.play()}catch(error){
   if(!(error instanceof DOMException)||error.name!=='NotAllowedError')throw new Error('播放器未能开始播放。')
   manualPlaybackRequired=true
  }
 }
 return {url:location.href,title:document.title.slice(0,180),login:captcha?'attention':loginForm?'logged-out':positiveLogin?'logged-in':'unknown',issue,courses:courses.slice(0,300),chapters:chapters.slice(0,500),chapterStructure:{navigation:chapterNavigation.length>0,navigationHasDataUrl:chapterNavigation.some(el=>(el.hasAttribute('data-url')&&visible(el))||Array.from(el.querySelectorAll('[data-url]')).some(visible)),iframes:Math.min(chapterIframes.length,1000),iframesWithSrc:Math.min(chapterIframes.filter(el=>el.hasAttribute('src')).length,1000)},activeChapter:current?chapterTitle(current.el):null,activeTarget:current?{selector:current.selector,text:chapterTitle(current.el),index:current.index,frameUrl:location.href}:null,completion:current?completion(current.context,current.el):'unknown',visibleVideos:Math.min(media.length,1000),media:video?{state:video.ended?'ended':video.paused?'paused':video.readyState<3?'buffering':'playing',currentTime:Number.isFinite(video.currentTime)?video.currentTime:0,duration:Number.isFinite(video.duration)?video.duration:0,error:!!video.error}:null,...(manualPlaybackRequired?{manualPlaybackRequired:true as const}:{})}
}
