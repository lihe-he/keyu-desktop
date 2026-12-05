// @vitest-environment jsdom
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { probeDocument } from '../../src/main/adapters/probe'
import { recipes } from '../../src/main/adapters/recipes'
import { platformIds } from '../../src/shared/contracts'
function media(values:Record<string,unknown>={}){const v=document.createElement('video');document.body.append(v);for(const [k,value] of Object.entries({currentTime:3,duration:10,ended:false,paused:false,readyState:4,error:null,...values}))Object.defineProperty(v,k,{value,configurable:true});return v}
beforeEach(()=>{document.body.innerHTML='';Object.defineProperty(document.body,'innerText',{configurable:true,get:()=>document.body.textContent});vi.spyOn(Element.prototype,'getBoundingClientRect').mockReturnValue({x:0,y:0,width:200,height:80,top:0,left:0,right:200,bottom:80,toJSON:()=>({})});vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue();vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})})
afterEach(()=>{Reflect.deleteProperty(document.body,'innerText');document.head.innerHTML='';vi.restoreAllMocks()})
// De-identified reconstruction of the accessible course-list structure observed
// on the user's page, not a saved page or a claim of real-course acceptance.
function personalCourses(){document.body.innerHTML=`<nav>我学的课 我教的课</nav><ul id="courseList">
 <li><a href="https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=101&clazzid=201&cpi=301"><img alt=""></a><h3><a href="https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=101&clazzid=201&cpi=301">测试课程甲</a></h3><p>示例学校 示例教师</p></li>
 <li><a href="https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=102&clazzid=202&cpi=301">课程已结束</a><h3><a href="https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=102&clazzid=202&cpi=301">测试课程乙</a></h3></li>
 </ul>`}
it('reads personal heading links without cover duplicates, teacher names or ended-status titles',async()=>{personalCourses();const r=await probeDocument(recipes.chaoxing);expect(r.courses.map(c=>c.title)).toEqual(['测试课程甲','测试课程乙']);expect(r.courses.every(c=>c.completion==='unknown')).toBe(true);expect(r.courses[0].url).toContain('/visit/stucoursemiddle?');expect(r.courses.every(c=>!c.target)).toBe(true)})
it('does not treat a weekly timetable as the personal course list',async()=>{document.body.innerHTML='<h2>我的课表</h2><table><tr><td>周一 测试课程甲</td></tr></table>';expect((await probeDocument(recipes.chaoxing)).courses).toEqual([])})
it('requires personal-course context and does not import a public catalogue',async()=>{personalCourses();document.querySelector('nav')!.remove();expect((await probeDocument(recipes.chaoxing)).courses).toEqual([])})
it('does not import personal courses through a visible login challenge',async()=>{personalCourses();document.body.insertAdjacentHTML('afterbegin','<input type="password">');const r=await probeDocument(recipes.chaoxing);expect(r.courses).toEqual([]);expect(r.login).toBe('logged-out')})
it('deduplicates repeated heading URLs but preserves different courses with equal names',async()=>{personalCourses();const list=document.querySelector('#courseList')!;list.insertAdjacentHTML('beforeend',list.firstElementChild!.outerHTML);document.querySelectorAll('h3 a')[1].textContent='测试课程甲';expect((await probeDocument(recipes.chaoxing)).courses.map(c=>c.title)).toEqual(['测试课程甲','测试课程甲'])})
it('excludes hidden course headings',async()=>{personalCourses();(document.querySelector('h3 a') as HTMLElement).style.display='none';expect((await probeDocument(recipes.chaoxing)).courses.map(c=>c.title)).toEqual(['测试课程乙'])})
it('reads the observed v24 heading structure without treating course closure as completion',async()=>{
 document.body.innerHTML='<nav>我学的课 我教的课</nav><ul id="stuCourseList"><li><a href="https://v24.chaoxing.com/courselist/opencoursenewfy?role=3&courseId=101&clazzId=201&cpi=301&ckenc=synthetic">本课程已结课</a><h3><a href="https://v24.chaoxing.com/courselist/opencoursenewfy?role=3&courseId=101&clazzId=201&cpi=301&ckenc=synthetic">脱敏课程甲</a></h3><p>示例教师</p></li></ul>'
 const result=await probeDocument(recipes.chaoxing)
 expect(result.courses).toHaveLength(1);expect(result.courses[0].title).toBe('脱敏课程甲');expect(result.courses[0].completion).toBe('unknown')
})
it('reports chapter shell layout without returning navigation or iframe URLs',async()=>{
 document.body.innerHTML='<li dataname="zj"><a title="章节" data-url="https://private.example/chapter?token=never-return">章节</a></li><iframe id="frame_content-zj"></iframe><iframe id="frame_content-player" src="https://private.example/frame?token=never-return"></iframe>'
 const result=await probeDocument(recipes.chaoxing)
 expect(result.chapterStructure).toEqual({navigation:true,navigationHasDataUrl:true,iframes:2,iframesWithSrc:1})
 expect(JSON.stringify(result.chapterStructure)).not.toMatch(/private\.example|token=never-return|https?:/)
})
it('does not count data-url attributes inside hidden chapter navigation',async()=>{
 document.body.innerHTML='<li dataname="zj"><a title="章节" style="display:none" data-url="https://private.example/chapter?token=never-return">章节</a></li>'
 expect((await probeDocument(recipes.chaoxing)).chapterStructure).toMatchObject({navigation:true,navigationHasDataUrl:false})
})
it.each(platformIds)('reads candidate chapter structure for %s without asserting real compatibility',async p=>{const cls=p==='chaoxing'?'chapter_item':p==='icourse'?'j-lesson':'video-item';document.body.innerHTML='<a class="'+cls+'" href="https://www.chaoxing.com/course/1">视频 第一章</a>';const r=await probeDocument(recipes[p]);expect(r.chapters).toHaveLength(1);expect(r.chapters[0].kind).toBe('video')})
it('reads visible media state and explicit ended',async()=>{media();let r=await probeDocument(recipes.chaoxing);expect(r.media?.state).toBe('playing');document.querySelector('video')!.remove();media({ended:true,currentTime:10});r=await probeDocument(recipes.chaoxing);expect(r.media?.state).toBe('ended')})
it('does not infer ended solely from matching times',async()=>{media({currentTime:10,paused:true});expect((await probeDocument(recipes.chaoxing)).media?.state).toBe('paused')})
it('reads the modern Chaoxing knowledge-id chapter tree',async()=>{
 document.body.innerHTML=`<ul id="chapter-tree">
  <li id="cur101" data-knowledgeid="101"><a href="https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=1&knowledgeid=101"><span class="chapter_title">视频 第一节</span></a></li>
  <li id="cur102" data-knowledge-id="102"><a href="https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=1&knowledgeid=102"><span class="catalogTitle">视频 第二节</span></a></li>
 </ul>`
 const r=await probeDocument(recipes.chaoxing)
 expect(r.chapters.map(c=>c.title)).toEqual(['视频 第一节','视频 第二节'])
 expect(r.chapters.map(c=>c.url)).toEqual([
  'https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=1&knowledgeid=101',
  'https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=1&knowledgeid=102',
 ])
 expect(r.chapters.every(c=>c.target?.frameUrl===location.href)).toBe(true)
})
it('uses a nested chapter title instead of numbering and row status text',async()=>{
 document.body.innerHTML='<div class="chapter_item"><span class="chapter_title" title="视频 第一节">1.1 视频 第一节</span><span class="status">未完成</span></div>'
 const r=await probeDocument(recipes.chaoxing)
 expect(r.chapters).toHaveLength(1)
 expect(r.chapters[0].title).toBe('视频 第一节')
})
it('excludes catalog groups and reads only native chapter rows in the modern Chaoxing tree',async()=>{
 document.body.innerHTML=`<div id="content1"><div id="coursetree"><ul>
  <li><div class="posCatalog_select firstLayer" id="100"><span class="posCatalog_title" title="数据通信">1 数据通信</span></div>
   <div class="posCatalog_level"><ul>
    <li><div class="posCatalog_select" id="cur101"><span class="posCatalog_name" title="通信方式"><em class="posCatalog_sbar">1.1</em> 通信方式</span></div></li>
    <li><div class="posCatalog_select posCatalog_active" id="cur102"><span class="posCatalog_name" title="数据同步方式"><em class="posCatalog_sbar">1.2</em> 数据同步方式</span></div>
     <ul><li><div class="posCatalog_select" id="cur103"><span class="posCatalog_name" title="同步传输"><em class="posCatalog_sbar">1.2.1</em> 同步传输</span></div></li></ul>
    </li>
   </ul></div>
  </li>
 </ul></div></div>`
 const r=await probeDocument(recipes.chaoxing)
 expect(r.chapters.map(c=>c.title)).toEqual(['通信方式','数据同步方式','同步传输'])
 expect(r.chapters.map(c=>c.target?.selector)).toEqual(['.posCatalog_name','.posCatalog_name','.posCatalog_name'])
 expect(r.activeChapter).toBe('数据同步方式')
 expect(r.activeTarget).toEqual(r.chapters[1].target)
})
it('reads legacy chapter titles without turning native script links into navigable URLs',async()=>{
 document.body.innerHTML='<div id="content1"><div id="coursetree"><ul><li><h4 id="cur101"><a title="通信方式" href="javascript:toOld(101)"><span class="hideChapterNumber">1.1</span>通信方式</a></h4></li></ul></div></div>'
 const r=await probeDocument(recipes.chaoxing)
 expect(r.chapters).toHaveLength(1)
 expect(r.chapters[0].title).toBe('通信方式')
 expect(r.chapters[0].url).toBe(location.href)
 await expect(probeDocument(recipes.chaoxing,'click',r.chapters[0].target)).rejects.toThrow('手动')
})
it('does not choose among multiple visible videos',async()=>{media();media();expect((await probeDocument(recipes.chaoxing)).media).toBeNull();await expect(probeDocument(recipes.chaoxing,'play')).rejects.toThrow('唯一')})
it('reports a distinct result for a browser requiring a user gesture',async()=>{
 media({paused:true,currentTime:0});vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(new DOMException('gesture required','NotAllowedError'))
 const result=await probeDocument(recipes.chaoxing,'play')
 expect(result.manualPlaybackRequired).toBe(true);expect(result.media?.state).toBe('paused')
})
it.each([new DOMException('unsupported source','NotSupportedError'),new Error('NotAllowedError')])('does not offer manual activation for %s',async error=>{
 media();vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(error)
 await expect(probeDocument(recipes.chaoxing,'play')).rejects.toThrow('播放器未能开始播放')
})
it('ignores hidden login fields',async()=>{document.body.innerHTML='<input type="password" style="display:none">';expect((await probeDocument(recipes.chaoxing)).login).toBe('unknown')})
it('detects login without reading password or cookies',async()=>{document.body.innerHTML='<input type="password" value="secret-do-not-read">';vi.spyOn(HTMLInputElement.prototype,'value','get').mockImplementation(()=>{throw Error('password read')});vi.spyOn(document,'cookie','get').mockImplementation(()=>{throw Error('cookie read')});const r=await probeDocument(recipes.chaoxing);expect(r.login).toBe('logged-out');expect(JSON.stringify(r)).not.toContain('secret-do-not-read')})
it('detects visible captcha and stops for human action',async()=>{document.body.innerHTML='<div class="captcha">校验</div>';const r=await probeDocument(recipes.chaoxing);expect(r.login).toBe('attention');expect(r.issue).toContain('验证码')})
it('detects manual assessment dialog',async()=>{document.body.innerHTML='<div role="dialog">请完成答题</div>';expect((await probeDocument(recipes.chaoxing)).issue).toContain('人工')})
it('detects locked and assessment chapters separately',async()=>{document.body.innerHTML='<a class="chapter_item locked">视频 未解锁</a><a class="chapter_item">章节测验</a>';const r=await probeDocument(recipes.chaoxing);expect(r.chapters[0].locked).toBe(true);expect(r.chapters[1].kind).toBe('manual')})
it('only explicit completion is complete',async()=>{document.body.innerHTML='<a class="chapter_item" aria-current="true" title="未完成">视频</a>';expect((await probeDocument(recipes.chaoxing)).completion).toBe('incomplete');document.querySelector('a')!.setAttribute('title','已完成');expect((await probeDocument(recipes.chaoxing)).completion).toBe('complete')})
it('refuses stale click targets',async()=>{document.body.innerHTML='<a class="chapter_item">changed</a>';await expect(probeDocument(recipes.chaoxing,'click',{selector:'.chapter_item',text:'original',index:0,frameUrl:location.href})).rejects.toThrow('改变')})
it('refuses JavaScript chapter links',async()=>{document.body.innerHTML='<a class="chapter_item" href="javascript:alert(1)">视频</a>';await expect(probeDocument(recipes.chaoxing,'click',{selector:'.chapter_item',text:'视频',index:0,frameUrl:location.href})).rejects.toThrow('手动')})
it.each([' javascript:alert(1)','java\tscript:alert(1)','java\nscript:alert(1)',' data:text/plain,payload'])('refuses unsafe chapter URLs after browser URL normalization: %j',async href=>{
 const link=document.createElement('a');link.className='chapter_item';link.setAttribute('href',href);link.textContent='视频';document.body.append(link)
 const chapter=(await probeDocument(recipes.chaoxing)).chapters[0],click=vi.spyOn(link,'click').mockImplementation(()=>{})
 await expect(probeDocument(recipes.chaoxing,'click',chapter.target)).rejects.toThrow('手动')
 expect(click).not.toHaveBeenCalled()
})
it('allows an HTTPS chapter link after URL normalization',async()=>{
 document.body.innerHTML='<a class="chapter_item" href="https://mooc1-2.chaoxing.com/knowledge/cards?chapterId=1">视频</a>'
 const chapter=(await probeDocument(recipes.chaoxing)).chapters[0],click=vi.spyOn(document.querySelector('a')!,'click').mockImplementation(()=>{})
 await probeDocument(recipes.chaoxing,'click',chapter.target)
 expect(click).toHaveBeenCalledOnce()
})
it('resolves relative chapter links using the document base URL',async()=>{
 document.head.innerHTML='<base href="https://mooc1-2.chaoxing.com/course/">'
 document.body.innerHTML='<a class="chapter_item" href="../knowledge/cards?chapterId=1">视频</a>'
 const result=await probeDocument(recipes.chaoxing)
 expect(result.chapters[0].url).toBe('https://mooc1-2.chaoxing.com/knowledge/cards?chapterId=1')
 const click=vi.spyOn(document.querySelector('a')!,'click').mockImplementation(()=>{})
 await probeDocument(recipes.chaoxing,'click',result.chapters[0].target)
 expect(click).toHaveBeenCalledOnce()
})
it('pauses audio and video without manipulating progress',async()=>{const v=media();document.body.append(document.createElement('audio'));await probeDocument(recipes.chaoxing,'pause');expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledTimes(2);expect(v.currentTime).toBe(3)})

describe('chapter control identity and visible status',()=>{
 it('keeps DOM order across selector variants and excludes parent groups',async()=>{
  document.body.innerHTML='<section class="chapter_unit" data-completion="complete"><a class="posCatalog_name" href="https://www.chaoxing.com/knowledge/cards?chapterId=1">视频 第一节</a><a class="chapter_item" href="https://www.chaoxing.com/knowledge/cards?chapterId=2">视频 第二节</a></section>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters.map(c=>c.title)).toEqual(['视频 第一节','视频 第二节'])
  expect(r.chapters.map(c=>c.completion)).toEqual(['unknown','unknown'])
  expect(r.chapters.map(c=>c.target?.selector)).toEqual(['.posCatalog_name','.chapter_item'])
 })
 it('deduplicates overlapping selectors for the same control',async()=>{
  document.body.innerHTML='<a class="chapter_item posCatalog_name" href="https://www.chaoxing.com/knowledge/cards?chapterId=1">视频 第一节</a>'
  expect((await probeDocument(recipes.chaoxing)).chapters).toHaveLength(1)
 })
 it('preserves different in-page controls with the same title and URL',async()=>{
  document.body.innerHTML='<button class="chapter_item">视频 导论</button><button class="chapter_item">视频 导论</button>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters).toHaveLength(2);expect(r.chapters.map(c=>c.target?.index)).toEqual([0,1])
  expect(r.chapters[0].url).toBe(r.chapters[1].url)
 })
 it('inherits one chapter row status and lock while retaining its leaf title',async()=>{
  document.body.innerHTML='<a class="chapter_item current" aria-disabled="true"><span class="posCatalog_name">视频 第一节</span><i class="status">未完成</i></a>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters).toHaveLength(1);expect(r.chapters[0]).toMatchObject({title:'视频 第一节',completion:'incomplete',locked:true})
  expect(r.activeChapter).toBe('视频 第一节');expect(r.activeTarget).toEqual(r.chapters[0].target)
  await expect(probeDocument(recipes.chaoxing,'click',r.chapters[0].target)).rejects.toThrow('解锁状态')
 })
 it('retains an intermediate chapter row active marker under a single-item wrapper',async()=>{
  document.body.innerHTML='<section class="chapter_unit"><div class="chapter_item current"><span class="posCatalog_name">视频 第一节</span></div></section>'
  expect((await probeDocument(recipes.chaoxing)).activeChapter).toBe('视频 第一节')
 })
 it('keeps one action and its row status when an anchor contains repeated labels',async()=>{
  document.body.innerHTML='<a class="chapter_item current" aria-disabled="true" href="https://www.chaoxing.com/course/1"><span class="posCatalog_name">视频 第一节</span><span class="posCatalog_name">视频 第一节</span><i class="status">未完成</i></a>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters).toHaveLength(1);expect(r.chapters[0]).toMatchObject({completion:'incomplete',locked:true})
  expect(r.activeChapter).toBe('视频 第一节')
 })
 it('ignores a hidden completed marker on a visibly incomplete chapter',async()=>{
  document.body.innerHTML='<a class="chapter_item current" title="未完成">视频 第一节<i style="display:none" data-completion="complete"></i></a>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters[0].completion).toBe('incomplete');expect(r.completion).toBe('incomplete')
 })
 it('keeps conflicting visible completion markers unknown',async()=>{
  document.body.innerHTML='<a class="chapter_item current" title="未完成" data-completion="complete">视频 第一节</a>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters[0].completion).toBe('unknown');expect(r.completion).toBe('unknown')
 })
 it('does not use hidden text status as completion evidence',async()=>{
  document.body.innerHTML='<a class="chapter_item">视频 第一节<i class="status" style="display:none">已完成</i></a>'
  expect((await probeDocument(recipes.chaoxing)).chapters[0].completion).toBe('unknown')
 })
 it('reads a visible Chaoxing native completion icon on one active chapter row',async()=>{
  document.body.innerHTML='<div class="posCatalog_select posCatalog_active" id="cur101"><span class="posCatalog_name" title="视频 第一节">视频 第一节</span><span class="icon_Completed"></span></div>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters).toHaveLength(1)
  expect(r.chapters[0].completion).toBe('complete');expect(r.completion).toBe('complete')
 })
 it.each(['display:none','visibility:hidden'])('ignores a hidden Chaoxing native completion icon: %s',async style=>{
  document.body.innerHTML='<div class="posCatalog_select posCatalog_active" id="cur101"><span class="posCatalog_name" title="视频 第一节">视频 第一节</span><span class="icon_Completed" style="'+style+'"></span></div>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters[0].completion).toBe('unknown');expect(r.completion).toBe('unknown')
 })
 it('retains an explicit incomplete status when the native completion icon is hidden',async()=>{
  document.body.innerHTML='<div class="posCatalog_select posCatalog_active" id="cur101" title="未完成"><span class="posCatalog_name" title="视频 第一节">视频 第一节</span><span class="icon_Completed" style="display:none"></span></div>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters[0].completion).toBe('incomplete');expect(r.completion).toBe('incomplete')
 })
 it('keeps a visible native completion icon and explicit incomplete status unknown',async()=>{
  document.body.innerHTML='<div class="posCatalog_select posCatalog_active" id="cur101" title="未完成"><span class="posCatalog_name" title="视频 第一节">视频 第一节</span><span class="icon_Completed"></span></div>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters[0].completion).toBe('unknown');expect(r.completion).toBe('unknown')
 })
 it('keeps native completion icons local to their chapter instead of a catalog group or sibling',async()=>{
  document.body.innerHTML=`<section class="chapter_unit">
   <div class="posCatalog_select firstLayer" id="100"><span class="posCatalog_title">第一章</span><span class="icon_Completed"></span></div>
   <div class="posCatalog_level">
    <div class="posCatalog_select" id="cur101"><span class="posCatalog_name" title="视频 第一节">视频 第一节</span><span class="icon_Completed"></span></div>
    <div class="posCatalog_select posCatalog_active" id="cur102"><span class="posCatalog_name" title="视频 第二节">视频 第二节</span></div>
   </div>
  </section>`
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters.map(c=>c.title)).toEqual(['视频 第一节','视频 第二节'])
  expect(r.chapters.map(c=>c.completion)).toEqual(['complete','unknown'])
  expect(r.activeChapter).toBe('视频 第二节');expect(r.completion).toBe('unknown')
 })
 it('does not inherit a catalog group completion icon through a single-chapter wrapper',async()=>{
  document.body.innerHTML=`<section class="chapter_unit">
   <div class="posCatalog_select firstLayer"><span class="posCatalog_title">第一章</span><span class="icon_Completed"></span></div>
   <div class="posCatalog_select posCatalog_active" id="cur101"><span class="posCatalog_name" title="视频 第一节">视频 第一节</span></div>
  </section>`
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters).toHaveLength(1)
  expect(r.chapters[0].completion).toBe('unknown');expect(r.completion).toBe('unknown')
 })
 it('ignores a nested group completion icon inside an otherwise incomplete native chapter row',async()=>{
  document.body.innerHTML=`<div class="posCatalog_select posCatalog_active" id="cur101">
   <span class="posCatalog_name" title="视频 第一节">视频 第一节</span>
   <div class="posCatalog_select firstLayer"><span class="posCatalog_title">附录</span><span class="icon_Completed"></span></div>
  </div>`
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters).toHaveLength(1)
  expect(r.chapters[0].completion).toBe('unknown');expect(r.completion).toBe('unknown')
 })
 it('does not inherit another native row icon when its title exceeds the chapter candidate limit',async()=>{
  const longTitle='章'.repeat(161)
  document.body.innerHTML=`<section class="chapter_unit" title="章节目录">
   <div class="posCatalog_select" id="cur101"><span class="posCatalog_name" title="${longTitle}">${longTitle}</span><span class="icon_Completed"></span></div>
   <div class="posCatalog_select posCatalog_active" id="cur102"><span class="posCatalog_name" title="视频 第二节">视频 第二节</span></div>
  </section>`
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters).toHaveLength(1)
  expect(r.chapters[0].title).toBe('视频 第二节')
  expect(r.chapters[0].completion).toBe('unknown');expect(r.completion).toBe('unknown')
 })
 it.each(['icourse','zhihuishu'] as const)('ignores the Chaoxing native completion icon on %s',async platform=>{
  const chapterClass=platform==='icourse'?'j-lesson':'video-item'
  document.body.innerHTML='<div class="'+chapterClass+' active">视频 第一节<span class="icon_Completed"></span></div>'
  const r=await probeDocument(recipes[platform])
  expect(r.chapters).toHaveLength(1)
  expect(r.chapters[0].completion).toBe('unknown');expect(r.completion).toBe('unknown')
 })
 it('ignores current navigation and a current parent group',async()=>{
  document.body.innerHTML='<nav aria-current="true">我的课程</nav><section class="chapter_unit current"><a class="chapter_item">视频 第一节</a><a class="chapter_item">视频 第二节</a></section>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.activeChapter).toBeNull();expect(r.activeTarget).toBeNull()
 })
 it('reads candidate active markers on the supported videoItem variant',async()=>{
  document.body.innerHTML='<button class="videoItem active">导论</button>'
  const r=await probeDocument(recipes.zhihuishu)
  expect(r.activeChapter).toBe('导论');expect(r.activeTarget).toMatchObject({selector:'.videoItem',index:0})
 })
 it('keeps the active position for chapters with equal titles',async()=>{
  document.body.innerHTML='<button class="chapter_item">视频 导论</button><button class="chapter_item" aria-current="true">视频 导论</button>'
  expect((await probeDocument(recipes.chaoxing)).activeTarget).toMatchObject({selector:'.chapter_item',text:'视频 导论',index:1})
 })
 it('reports multiple active chapters without choosing or claiming completion',async()=>{
  document.body.innerHTML='<button class="chapter_item current" data-completion="complete">视频 导论</button><button class="chapter_item" aria-current="true">视频 导论</button>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.issue).toContain('多个当前章节');expect(r.activeChapter).toBeNull();expect(r.activeTarget).toBeNull();expect(r.completion).toBe('unknown')
 })
 it('refuses an obsolete group target after finding individual controls',async()=>{
  document.body.innerHTML='<section class="chapter_unit"><a class="chapter_item">视频 第一节</a><a class="chapter_item">视频 第二节</a></section>'
  await expect(probeDocument(recipes.chaoxing,'click',{selector:'.chapter_unit',text:'视频 第一节视频 第二节',index:0,frameUrl:location.href})).rejects.toThrow('改变')
 })
 it.each(['aria-disabled="true"','data-locked="true"'])('inherits a multi-chapter group restriction: %s',async restriction=>{
  document.body.innerHTML='<section class="chapter_unit" '+restriction+'><a class="chapter_item">视频 第一节</a><a class="chapter_item">视频 第二节</a></section>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters).toHaveLength(2);expect(r.chapters.map(c=>c.locked)).toEqual([true,true])
  expect(r.activeChapter).toBeNull();expect(r.chapters.map(c=>c.completion)).toEqual(['unknown','unknown'])
 })
 it.each(['disabled','data-locked="true"','title="尚未开放"','aria-label="请先完成前置任务"'])('respects a noncandidate wrapper restriction: %s',async restriction=>{
  document.body.innerHTML='<div '+restriction+'><a class="chapter_item">视频 第一节</a><a class="chapter_item">视频 第二节</a></div>'
  expect((await probeDocument(recipes.chaoxing)).chapters.map(c=>c.locked)).toEqual([true,true])
 })
 it('does not transfer a sibling restriction or lock text to an unlocked chapter',async()=>{
  document.body.innerHTML='<section class="chapter_unit"><a class="chapter_item">视频 第一节</a><a class="chapter_item" data-locked="true">视频 第二节 未解锁</a></section>'
  expect((await probeDocument(recipes.chaoxing)).chapters.map(c=>c.locked)).toEqual([false,true])
 })
 it('does not read a hidden sibling restriction through an ancestor context',async()=>{
  document.body.innerHTML='<section class="chapter_unit"><a class="chapter_item">视频 第一节</a><a class="chapter_item" style="display:none" data-locked="true">视频 第二节 未解锁</a></section>'
  const r=await probeDocument(recipes.chaoxing)
  expect(r.chapters).toHaveLength(1);expect(r.chapters[0].locked).toBe(false)
 })
 it('retains one chapter row visible text restriction outside its title leaf',async()=>{
  document.body.innerHTML='<a class="chapter_item"><span class="posCatalog_name">视频</span><i class="status">未解锁</i></a>'
  const r=await probeDocument(recipes.chaoxing),click=vi.spyOn(document.querySelector('.posCatalog_name') as HTMLElement,'click').mockImplementation(()=>{})
  expect(r.chapters).toHaveLength(1);expect(r.chapters[0]).toMatchObject({title:'视频',locked:true})
  await expect(probeDocument(recipes.chaoxing,'click',r.chapters[0].target)).rejects.toThrow('解锁状态')
  expect(click).not.toHaveBeenCalled()
 })
 it.each(['section class="chapter_unit"','div'])('refuses a stale click when an ancestor becomes restricted: %s',async wrapper=>{
  document.body.innerHTML='<'+wrapper+'><a class="chapter_item">视频 第一节</a><a class="chapter_item">视频 第二节</a></'+wrapper.split(' ')[0]+'>'
  const r=await probeDocument(recipes.chaoxing),click=vi.spyOn(document.querySelector('a') as HTMLElement,'click').mockImplementation(()=>{})
  document.body.firstElementChild!.setAttribute('aria-disabled','true')
  await expect(probeDocument(recipes.chaoxing,'click',r.chapters[0].target)).rejects.toThrow('解锁状态')
  expect(click).not.toHaveBeenCalled()
 })
})
