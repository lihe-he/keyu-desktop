import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { join } from 'node:path'
import type { Command, Snapshot, Task } from '../../src/shared/contracts'
import { platformOf } from '../../src/shared/platforms'
import { createTestDataDirectory, removeTestDataDirectory } from './test-data'
// Defer database-backed main-process inspection to the event loop. Inspector evaluation
// can otherwise interrupt a synchronous SQLite query and attempt to re-enter it.
let app:ElectronApplication,page:Page,data:string
const env=()=>{const e:NodeJS.ProcessEnv={...process.env,CAMPUS_TEST_MODE:'1',CAMPUS_USER_DATA:data};delete e.ELECTRON_RUN_AS_NODE;return Object.fromEntries(Object.entries(e).filter((pair):pair is [string,string]=>pair[1]!==undefined))}
async function launch(){app=await electron.launch({args:['.'],env:env()});page=await app.firstWindow();await page.waitForFunction(()=>!!window.campus);return page}
async function command(c:Command):Promise<any>{const r=await page.evaluate(c=>window.campus.command(c),c);if(!r.ok)throw new Error(r.error);return r.data}
async function snapshot():Promise<Snapshot>{return page.evaluate(async()=>{const r=await window.campus.snapshot();if(!r.ok)throw Error(r.error);return r.data})}
async function resizeMainWindow(width:number,height:number):Promise<void>{
 await app.evaluate(({BrowserWindow},size)=>{
  const window=BrowserWindow.getAllWindows().find(candidate=>candidate.getTitle()==='网课助手')
  if(!window)throw new Error('The application window was not found')
  if(window.isMinimized())window.restore()
  if(window.isMaximized())window.unmaximize()
  window.show();window.setSize(size.width,size.height);window.focus()
 },{width,height})
 await expect.poll(()=>app.evaluate(({BrowserWindow},size)=>{
  const actual=BrowserWindow.getAllWindows().find(window=>window.getTitle()==='网课助手')?.getSize()
  return !!actual&&Math.abs(actual[0]-size.width)<=8&&Math.abs(actual[1]-size.height)<=8
 },{width,height})).toBe(true)
}
test.beforeEach(async()=>{data=await createTestDataDirectory('e2e');await launch()})
test.afterEach(async()=>{await app?.close();if(data){const ownedDirectory=data;data='';await removeTestDataDirectory(ownedDirectory)}})

test('AI study assistant routes all four protocols and keeps their keys isolated across restarts',async({},testInfo)=>{
 const requests:{path:string|undefined;authorization:string|undefined;apiKey:unknown;version:unknown;cookie:string|undefined;body:any}[]=[]
 const notes='二分查找每次排除一半候选。',slowNotes='测试中止等待。',testPrompt='请回复：连接正常。'
 let slowClosed=false
 const server=createServer(async(request,response)=>{
  const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(chunk)
  const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const responses=request.url==='/v1/responses',anthropic=request.url==='/v1/messages'
  const input=responses?body.input:body.messages?.at(-1)?.content
  requests.push({path:request.url,authorization:request.headers.authorization,apiKey:request.headers['x-api-key'],version:request.headers['anthropic-version'],cookie:request.headers.cookie,body})
  if(input===slowNotes){response.once('close',()=>{slowClosed=true});return}
  response.setHeader('Content-Type','application/json')
  const content=input===testPrompt?'连接正常。':'复习提纲：二分查找要求数据有序。\n<b>模型返回的普通文本</b>'
  response.end(JSON.stringify(responses?{output:[{type:'message',role:'assistant',content:[{type:'output_text',text:content}]}]}:
   anthropic?{content:[{type:'text',text:content}]}:{choices:[{message:{content}}]}))
 })
 server.listen(0,'127.0.0.1');await once(server,'listening')
 try{
  const address=server.address();if(!address||typeof address==='string')throw new Error('Expected a local test server')
  const origin=`http://127.0.0.1:${address.port}`,base=`${origin}/v1`
  const profiles=[
   {protocol:'openai-chat',path:'/v1/chat/completions',base},
   {protocol:'openai-responses',path:'/v1/responses',base},
   {protocol:'anthropic',path:'/v1/messages',base},
   {protocol:'deepseek',path:'/chat/completions',base:origin}
  ]
  const keyFor=(protocol:string)=>`e2e-key-${protocol}-fixture`
  const modelFor=(protocol:string)=>`fixture-${protocol}`
  const openAi=()=>page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'AI 学习助手'}).click()
  const text=()=>page.getByLabel('笔记或问题')
  const send=()=>page.getByRole('button',{name:'发送给 AI'})
  const protocolPicker=()=>page.getByLabel('接口协议')
  const apiKey=()=>page.getByLabel('API 密钥')
  const checkConnection=async()=>{
   await page.getByRole('button',{name:'测试连接'}).click()
   await expect(page.getByText('连接成功，模型已返回文字。')).toBeVisible()
  }
  const choose=async(protocol:string)=>{
   await protocolPicker().selectOption(protocol)
   await expect(protocolPicker()).toBeEnabled()
   await expect(protocolPicker()).toHaveValue(protocol)
  }
  const save=async(protocol:string,path:string)=>{
   await page.getByLabel('API 基础地址').fill(`${origin}${path}`)
   await page.getByLabel('模型名称').fill(modelFor(protocol))
   await apiKey().fill(keyFor(protocol))
   await expect(apiKey()).toHaveValue(keyFor(protocol))
   await page.getByRole('button',{name:'保存配置'}).click()
   await expect(page.getByText('模型配置已保存。')).toBeVisible()
   await expect(apiKey()).toHaveValue('')
   await expect(page.getByText(`${origin}${path}`,{exact:true})).toBeVisible()
  }
  await command({type:'account.add',platform:'chaoxing',label:'仅保留在本机的测试账号'})
  await openAi();await expect(page.getByRole('heading',{name:'AI 学习助手'})).toBeVisible()
  await expect(protocolPicker()).toHaveValue('openai-chat')
  await expect(page.getByLabel('API 基础地址')).toHaveValue('https://api.openai.com/v1')
  await expect(send()).toBeDisabled()
  await save(profiles[0].protocol,profiles[0].path)
   await page.getByLabel('模型名称').fill('fixture-openai-chat-draft')
   await protocolPicker().selectOption(profiles[1].protocol)
   await expect(protocolPicker()).toHaveValue(profiles[0].protocol)
   await expect(page.getByLabel('模型名称')).toHaveValue('fixture-openai-chat-draft')
   await expect(page.getByRole('alert')).toHaveText('请先保存当前修改，再切换接口协议。')
   await page.getByLabel('模型名称').fill(modelFor(profiles[0].protocol))
  await text().fill(notes)
  await expect(text()).toHaveValue(notes)
  expect(requests).toHaveLength(0)
  await checkConnection()
  expect(requests).toHaveLength(1)
  expect(requests[0].body.messages[1].content).toBe(testPrompt)

  await page.getByLabel('学习方式').selectOption('outline')
  const reply=()=>page.getByRole('region',{name:'AI 回复'})
  for(const [index,{protocol,path,base:expectedBase}] of profiles.entries()){
   if(index){
    await choose(protocol)
    await expect(reply()).toHaveCount(0)
    await expect(page.getByLabel('模型名称')).toHaveValue('')
    await expect(send()).toBeDisabled()
    await save(protocol,path)
   }
   await expect(page.getByLabel('API 基础地址')).toHaveValue(expectedBase)
   await expect(text()).toHaveValue(notes)
   await send().click()
   await expect(reply()).toContainText('复习提纲：二分查找要求数据有序。')
   await expect(reply()).toContainText('<b>模型返回的普通文本</b>');await expect(reply().locator('b')).toHaveCount(0)
   expect(requests).toHaveLength(index+2)
   const user={role:'user',content:notes},system=expect.stringContaining('复习提纲'),model=modelFor(protocol)
   const body=protocol==='openai-responses'?{model,stream:false,store:false,instructions:system,input:notes}:
    protocol==='anthropic'?{model,stream:false,max_tokens:expect.any(Number),system,messages:[user]}:
     {model,stream:false,messages:[{role:'system',content:system},user]}
   expect(requests[index+1]).toEqual({path,authorization:protocol==='anthropic'?undefined:`Bearer ${keyFor(protocol)}`,
    apiKey:protocol==='anthropic'?keyFor(protocol):undefined,version:protocol==='anthropic'?'2023-06-01':undefined,cookie:undefined,body})
  }
  const atRest=await readFile(join(data,'ai-provider.json'),'utf8'),saved=JSON.parse(atRest)
  for(const {protocol} of profiles){
   expect(atRest).not.toContain(keyFor(protocol))
   expect(saved.connections[protocol].encryptedKey).toEqual(expect.any(String))
  }
  expect(JSON.stringify(await snapshot())).not.toMatch(/e2e-key|encryptedKey/)
  expect(JSON.stringify(await command({type:'ai.settings.read'}))).not.toMatch(/e2e-key|encryptedKey/)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(window=>window.getTitle()==='网课助手')?.setSize(1080,720))
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
  await page.screenshot({path:testInfo.outputPath('ai-assistant.png')})

  await app.close();await launch();await openAi()
  await expect(protocolPicker()).toHaveValue('deepseek')
  await expect(page.getByLabel('API 基础地址')).toHaveValue(origin)
  await expect(text()).toHaveValue('')
  await expect(reply()).toHaveCount(0)
  expect(requests).toHaveLength(5)
  await checkConnection()
  expect(requests.at(-1)?.authorization).toBe(`Bearer ${keyFor('deepseek')}`)

  await choose('openai-chat');await expect(page.getByLabel('API 基础地址')).toHaveValue(base)
  await page.getByLabel('API 基础地址').fill(base+'/different')
  await expect(page.getByRole('button',{name:'测试连接'})).toBeDisabled()
  await page.getByRole('button',{name:'保存配置'}).click()
  await expect(page.getByRole('button',{name:'清除密钥'})).toHaveCount(0)
  await checkConnection()
  expect(requests.at(-1)).toMatchObject({path:'/v1/different/chat/completions',authorization:undefined})

  await choose('openai-responses')
  await text().fill(slowNotes);await expect(text()).toHaveValue(slowNotes);await send().click()
  await expect.poll(()=>requests.at(-1)?.body.input).toBe(slowNotes)
  expect(requests.at(-1)).toMatchObject({path:'/v1/responses',authorization:`Bearer ${keyFor('openai-responses')}`})
  await page.getByRole('button',{name:'停止等待'}).click()
  await expect(page.getByRole('alert')).toHaveText('已停止等待模型回复。')
  await expect.poll(()=>slowClosed).toBe(true)
  await expect(send()).toBeEnabled()
 }finally{
  server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))
 }
})

test('signed original-page buttons switch A to B to A and keep the chapters separate',async()=>{
 const a=await command({type:'account.add',platform:'chaoxing',label:'v24切换测试'})
 await command({type:'account.open',accountId:a.id});expect(await command({type:'courses.refresh',accountId:a.id})).toBe(2)
 const nav=page.getByRole('navigation',{name:'主导航'}),courses=(await snapshot()).courses
 const originalPage=async(name:'A'|'B')=>{
  await nav.getByRole('button',{name:'我的课程',exact:true}).click()
  await page.locator('.course-card').filter({has:page.getByRole('heading',{name:'测试课程 '+name+' · v24切换',exact:true})}).getByRole('button',{name:'打开原页',exact:true}).click()
  await expect(page.locator('h1')).toHaveText('学习工作台')
  await expect.poll(()=>app.evaluate(async(_e,id)=>{await new Promise<void>(r=>setImmediate(r));const wc=(globalThis as any).__campusTest.runtime.contentsFor(id);return wc.executeJavaScript('document.querySelector("h2")?.textContent')},a.id)).toBe('测试课程 '+name+' · 不是真实平台课程')
 }
 const chapters=async(name:'A'|'B')=>{
  await nav.getByRole('button',{name:'我的课程',exact:true}).click()
  await page.locator('.course-card').filter({has:page.getByRole('heading',{name:'测试课程 '+name+' · v24切换',exact:true})}).getByRole('button',{name:'选择章节',exact:true}).click()
  await expect(page.getByRole('dialog')).toBeVisible();await expect(page.locator('.chapter-row')).toHaveCount(2)
  for(const title of await page.locator('.chapter-row .grow').allTextContents())expect(title).toContain('测试课程 '+name)
  await page.getByRole('dialog').getByRole('button',{name:'取消',exact:true}).click()
 }
 await originalPage('A');await chapters('A');await originalPage('B');await chapters('B')
 // Refresh the retained native directory so its links carry a newer signature.
 await app.evaluate(async({webContents})=>{
  const wc=webContents.getAllWebContents().find(w=>w.mainFrame.framesInSubtree.some(f=>f.url.includes('/wfw/courselist/course3')))
  if(!wc)throw new Error('The account directory was discarded')
  await new Promise<void>((resolve,reject)=>{wc.once('did-finish-load',()=>resolve());wc.loadURL(wc.getURL()).catch(reject)})
 })
 await originalPage('A');await chapters('A');await originalPage('A')
 const state=await app.evaluate(async({webContents},id)=>{await new Promise<void>(r=>setImmediate(r));const t=(globalThis as any).__campusTest;return {count:webContents.getAllWebContents().length,bound: t.runtime.courseIsOpen(id.accountId,id.courseId),stored:JSON.stringify({courses:t.store.courses(),tasks:t.store.tasks(),logs:t.store.logs(),notices:t.store.notices()})}},{accountId:a.id,courseId:courses.find(c=>c.title.includes('课程 A'))!.id})
 expect(state.count).toBe(3);expect(state.bound).toBe(true);expect(state.stored).not.toMatch(/ckenc|space_token|synthetic-signature/)
 // Entering task mode also releases both browse documents.
 const task=await command({type:'task.add',courseId:courses.find(c=>c.title.includes('课程 A'))!.id,chapterIds:[]})
 await command({type:'queue.start',platform:'chaoxing'})
 await expect.poll(()=>app.evaluate(({webContents})=>webContents.getAllWebContents().length)).toBe(2)
 await command({type:'task.cancel',taskId:task.id});await expect.poll(()=>app.evaluate(({webContents})=>webContents.getAllWebContents().length)).toBe(1)
 // Closing an account view releases its retained directory as well.
 await command({type:'account.open',accountId:a.id});await command({type:'courses.refresh',accountId:a.id});await command({type:'course.open',courseId:courses[0].id})
 await command({type:'view.close',platform:'chaoxing'});await expect.poll(()=>app.evaluate(({webContents})=>webContents.getAllWebContents().length)).toBe(1)
})

test('a course redirect to A cannot be bound to B or read as B chapters',async()=>{
 const a=await command({type:'account.add',platform:'chaoxing',label:'v24误跳测试'})
 await command({type:'account.open',accountId:a.id});await command({type:'courses.refresh',accountId:a.id})
 const course=(await snapshot()).courses.find(c=>c.title.includes('课程 B'))!
 await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'我的课程',exact:true}).click()
 await page.locator('.course-card').filter({hasText:'测试课程 B · v24切换'}).getByRole('button',{name:'打开原页',exact:true}).click()
 await expect(page.getByRole('dialog')).toContainText('平台跳转到了另一门课程');await expect(page.locator('h1')).toHaveText('我的课程')
 expect(await app.evaluate(async(_e,ids)=>{await new Promise<void>(resolve=>setImmediate(resolve));return (globalThis as any).__campusTest.runtime.courseIsOpen(ids.accountId,ids.courseId)},{accountId:a.id,courseId:course.id})).toBe(false)
 await page.getByRole('button',{name:'知道了',exact:true}).click()
 await expect(command({type:'course.chapters',courseId:course.id})).rejects.toThrow('课程')
})

test('workbench page check reports only structure from the current signed directory and course',async({},testInfo)=>{
 const a=await command({type:'account.add',platform:'chaoxing',label:'v24目录测试'})
 const nav=page.getByRole('navigation',{name:'主导航'}),check=page.getByRole('button',{name:'检查当前页面',exact:true})
 await nav.getByRole('button',{name:'学习工作台',exact:true}).click();await expect(check).toBeDisabled()
 await page.getByRole('combobox',{name:'选择工作台账号'}).selectOption(a.id)
 await page.getByRole('button',{name:'打开平台登录'}).click();await expect(check).toBeEnabled()
 await command({type:'view.navigate',platform:'chaoxing',action:'home'})
 const location=()=>app.evaluate(async(_e,id)=>{
  await new Promise<void>(r=>setImmediate(r));const wc=(globalThis as any).__campusTest.runtime.contentsFor(id)
  return {loading:wc.isLoading(),url:wc.getURL(),frames:wc.mainFrame.framesInSubtree.map((f:any)=>f.url)}
 },a.id)
 await expect.poll(async()=>{const state=await location();return !state.loading&&state.frames.some((url:string)=>url.includes('/wfw/courselist/course3'))}).toBe(true)
 const initial=await location(),records=await snapshot()
 await expect(command({type:'view.check',platform:'chaoxing',accountId:'different-account'})).rejects.toThrow('页面已切换')
 await check.click()
 const dialog=page.getByRole('dialog',{name:'当前页面检查'}),result=dialog.getByRole('textbox',{name:'脱敏页面检查结果'})
 await expect(result).toHaveValue(/学习通个人空间、学习通 v24 课程目录、课程列表/)
 const report=await result.inputValue()
 expect(report).toContain('环境：自动化夹具')
 expect(report).toContain('平台页面：2 个')
 expect(report).toContain('课程 1 · 章节候选 0')
 expect(report).toContain('目录线索：章节导航 未见 · data-url 未见 · 章节 iframe 0（含 src 属性 0）')
 expect(report).not.toMatch(/v24目录测试|测试课程|https?:|synthetic|space_token|ckenc|fixtureAccount/)
 // Exercise copying without modifying the developer machine's clipboard.
 await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:()=>Promise.reject(new Error('clipboard fixture'))}}))
 await dialog.getByRole('button',{name:'复制结果'}).click()
 await expect(dialog.getByRole('status')).toContainText('按 Ctrl+C 复制')
 expect(await result.evaluate((output:HTMLTextAreaElement)=>output.value.slice(output.selectionStart,output.selectionEnd))).toBe(report)
 await dialog.getByRole('button',{name:'关闭',exact:true}).click();await expect(check).toBeEnabled()
 expect(await location()).toEqual(initial)
 expect(await snapshot()).toMatchObject({accounts:records.accounts,courses:[],tasks:[],notices:records.notices})

 expect(await command({type:'courses.refresh',accountId:a.id})).toBe(1)
 const [course]=(await snapshot()).courses
 await command({type:'course.open',courseId:course.id});await expect(check).toBeEnabled();await check.click()
 await expect(result).toHaveValue(/课程 0 · 章节候选 2 · 课程归属已核验可读取章节 2 · 可见视频 0/)
 await expect(result).toHaveValue(/课程标识拒绝 0/)
 await expect(result).toHaveValue(/浏览页 · 已关联课程/)
 expect(await result.inputValue()).not.toMatch(/测试课程|https?:|synthetic|courseid|clazzid/)
 await page.screenshot({path:testInfo.outputPath('workbench-page-check.png')})
})

test('successive normal course new-window links navigate each platform account view',async()=>{
 const destinations={chaoxing:'https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=fixture-A',icourse:'https://www.icourse163.org/learn/fixture-A',zhihuishu:'https://study.zhihuishu.com/learning/videoList?courseId=fixture-A'}
 for(const platform of ['chaoxing','icourse','zhihuishu'] as const){
  const a=await command({type:'account.add',platform,label:'新窗口课程测试 '+platform});await command({type:'account.open',accountId:a.id})
  for(const url of [destinations[platform],destinations[platform].replace('fixture-A','fixture-B')]){
   await app.evaluate(async(_e,target)=>{
    await new Promise<void>(r=>setImmediate(r));const wc=(globalThis as any).__campusTest.runtime.contentsFor(target.accountId)
    await wc.executeJavaScript('(()=>{const a=document.createElement("a");a.href='+JSON.stringify(target.url)+';a.target="_blank";a.textContent="测试课程入口";document.body.append(a);a.click()})()',true)
   },{accountId:a.id,url})
   await expect.poll(()=>app.evaluate((_e,id)=>(globalThis as any).__campusTest.runtime.contentsFor(id).getURL(),a.id)).toBe(url)
   expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length)).toBe(1)
  }
 }
 expect(await app.evaluate(({webContents})=>webContents.getAllWebContents().length)).toBe(4)
})

test('observed v24 legacy hop retries HTTPS once without retaining the signed address',async()=>{
 const a=await command({type:'account.add',platform:'chaoxing',label:'v24HTTPS测试'})
 await command({type:'account.open',accountId:a.id});await command({type:'courses.refresh',accountId:a.id})
 const [course]=(await snapshot()).courses
 expect(await command({type:'course.chapters',courseId:course.id})).toHaveLength(2)
 const s=await snapshot();expect(s.tasks).toHaveLength(0);expect(s.notices).toHaveLength(0)
 const stored=await app.evaluate(async(_e,id)=>{await new Promise<void>(r=>setImmediate(r));const t=(globalThis as any).__campusTest;return {url:t.runtime.contentsFor(id).getURL(),data:JSON.stringify({courses:t.store.courses(),logs:t.store.logs(),notices:t.store.notices()})}},a.id)
 expect(stored.url).toMatch(/^https:\/\/mooc1-2\.chaoxing\.com\//)
 expect(stored.data).not.toMatch(/ckenc|synthetic-hop-secret|synthetic-signature|space_token/)
})

test('repeated legacy hop stops after one HTTPS retry',async()=>{
 const a=await command({type:'account.add',platform:'chaoxing',label:'v24循环测试'})
 await command({type:'account.open',accountId:a.id});await command({type:'courses.refresh',accountId:a.id})
 await app.evaluate(async({app:mainApp,webContents},id)=>{
  await new Promise<void>(r=>setImmediate(r));const t=(globalThis as any).__campusTest,ses=t.runtime.contentsFor(id).session;t.secureHopCount=0
  const record=(wc:any)=>{if(wc.session===ses)wc.on('did-start-navigation',(_event:unknown,url:string)=>{if(url.startsWith('https://mooc1.chaoxing.com/visit/stucoursemiddle?'))t.secureHopCount++})}
  webContents.getAllWebContents().forEach(record);mainApp.on('web-contents-created',(_event,wc)=>record(wc))
 },a.id)
 const [course]=(await snapshot()).courses
 await expect(command({type:'course.chapters',courseId:course.id})).rejects.toThrow('主页面 · 服务端重定向')
 expect(await app.evaluate(()=> (globalThis as any).__campusTest.secureHopCount)).toBe(1)
 expect((await snapshot()).tasks).toHaveLength(0)
 expect(JSON.stringify((await snapshot()).notices)).not.toMatch(/synthetic-hop-secret|ckenc|核对登录/)
})

test('signed course HTTP redirects report the actual blocker without leaking the address',async()=>{
 const a=await command({type:'account.add',platform:'chaoxing',label:'v24跳转测试'})
 await command({type:'account.open',accountId:a.id});await command({type:'courses.refresh',accountId:a.id})
 const [course]=(await snapshot()).courses
 await expect(command({type:'course.chapters',courseId:course.id})).rejects.toThrow('主页面 · 服务端重定向')
 const s=await snapshot(),message=s.notices.find(n=>n.body.includes('服务端重定向'))?.body
 expect(message).toContain('HTTP');expect(message).toContain('mooc1.chaoxing.com');expect(message).toContain('/mycourse/studentcourse')
 expect(message).not.toMatch(/courseId|ckenc|synthetic-secret|核对登录/)
 expect(s.tasks).toHaveLength(0)
 const url=await app.evaluate(async(_e,id)=>{await new Promise<void>(r=>setImmediate(r));return (globalThis as any).__campusTest.runtime.contentsFor(id).getURL()},a.id)
 expect(url).not.toMatch(/^http:/)
})

test('v24 signed directory import resolves the current entry without storing credentials',async()=>{
 const a=await command({type:'account.add',platform:'chaoxing',label:'v24目录测试'})
 await command({type:'account.open',accountId:a.id});await command({type:'courses.refresh',accountId:a.id})
 const [course]=(await snapshot()).courses
 expect(course.url).toBe('https://v24.chaoxing.com/courselist/opencoursenewfy?role=3&courseId=101&clazzId=201&cpi=301')
 expect(course.completion).toBe('unknown')
 await command({type:'course.open',courseId:course.id})
 expect(await command({type:'course.chapters',courseId:course.id})).toHaveLength(2)
 // The chapter button must read the bound page after the user opens the course.
 await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'我的课程',exact:true}).click()
 await page.getByRole('button',{name:'选择章节',exact:true}).click()
 await expect(page.getByText('2 个已识别章节', {exact:true})).toBeVisible()
 await page.getByRole('dialog').getByRole('button',{name:'取消',exact:true}).click()
 // Opening from a stale course detail must not try the unsigned stored identity.
 const currentId=await app.evaluate((_e,id)=>(globalThis as any).__campusTest.runtime.contentsFor(id).id,a.id)
 await command({type:'course.open',courseId:course.id})
 expect(await app.evaluate((_e,id)=>(globalThis as any).__campusTest.runtime.contentsFor(id).id,a.id)).toBe(currentId)
 const reopenDirectory=async()=>{
  await command({type:'view.navigate',platform:'chaoxing',action:'home'})
  // A committed main frame does not mean the nested directory finished loading.
  await expect.poll(()=>app.evaluate(async(_e,id)=>{
   await new Promise<void>(r=>setImmediate(r));const wc=(globalThis as any).__campusTest.runtime.contentsFor(id)
   if(wc.isLoading())return false
   const frame=wc.mainFrame.framesInSubtree.find((f:any)=>f.url.includes('/wfw/courselist/course3'))
   return frame?.executeJavaScript('document.readyState === "complete" && !!document.querySelector("#stuCourseList h3 a")').catch(()=>false)??false
  },a.id)).toBe(true)
  expect(await command({type:'courses.refresh',accountId:a.id})).toBe(1)
 }
 await reopenDirectory()
 // A normal target=_blank course link belongs in the account view, not a login popup.
 await app.evaluate(async(_e,id)=>{await new Promise<void>(r=>setImmediate(r));const wc=(globalThis as any).__campusTest.runtime.contentsFor(id);const frame=wc.mainFrame.framesInSubtree.find((f:any)=>f.url.includes('/wfw/courselist/course3'));await frame.executeJavaScript('document.querySelector("#stuCourseList h3 a").click()')},a.id)
 await expect.poll(async()=>app.evaluate(async(_e,id)=>{
  await new Promise<void>(r=>setImmediate(r));const wc=(globalThis as any).__campusTest.runtime.contentsFor(id)
  return !wc.isLoading()&&wc.getURL().includes('/visit/stucoursemiddle')
 },a.id)).toBe(true)
 expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length)).toBe(1)
 // Reopen the directory to exercise the supported course command once more.
 await reopenDirectory()
 await command({type:'course.open',courseId:course.id});await command({type:'course.chapters',courseId:course.id});await command({type:'task.add',courseId:course.id,chapterIds:[]})
 const stored=await app.evaluate(async()=>{await new Promise<void>(r=>setImmediate(r));const s=(globalThis as any).__campusTest.store;return JSON.stringify({courses:s.courses(),tasks:s.tasks(),logs:s.logs(),notices:s.notices()})})
 expect(stored).not.toMatch(/ckenc|space_token|synthetic-signature|synthetic-context/)
})
test('three platform media flows, local stability record, account isolation and persisted storage',async({},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.screenshot({path:testInfo.outputPath('01-home.png')});
 expect((await snapshot()).accounts).toHaveLength(0)
 const ids:string[]=[]
 for(const platform of ['chaoxing','icourse','zhihuishu'] as const){
  const a=await command({type:'account.add',platform,label:'测试同学 · '+platform});ids.push(a.id)
  await command({type:'account.open',accountId:a.id});await command({type:'courses.refresh',accountId:a.id});
  const c=(await snapshot()).courses.find(c=>c.accountId===a.id)!
  if(platform==='chaoxing'){expect(c.url).toContain('https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle');expect(c.url).not.toContain('synthetic-context');expect(c.title).not.toContain('示例教师')}
  const chapters=await command({type:'course.chapters',courseId:c.id});expect(chapters).toHaveLength(2)
  await command({type:'task.add',courseId:c.id,chapterIds:[]})
 }
 const reportPath=join(data,'three-platform-fixture.jsonl')
 await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath})},reportPath)
 await page.getByRole('button',{name:'记录与设置',exact:true}).click()
 await page.getByRole('button',{name:'应用设置',exact:true}).click()
 const recorder=page.getByRole('region',{name:'稳定性记录'})
 await recorder.getByRole('button',{name:'开始记录'}).click()
 await expect(recorder.getByText('正在记录')).toBeVisible()
 expect((await snapshot()).tasks.every(t=>t.status==='queued')).toBe(true)
 await Promise.all((['chaoxing','icourse','zhihuishu'] as const).map(platform=>command({type:'queue.start',platform})))
 let s=await snapshot();expect(s.tasks.filter(t=>t.status==='running')).toHaveLength(3);expect(s.views).toHaveLength(3)
 await expect.poll(async()=>(await snapshot()).tasks.map(t=>({status:t.status,reason:t.reason})),{timeout:40000}).toEqual(expect.arrayContaining([expect.objectContaining({status:'finished'})]))
 await expect.poll(async()=>(await snapshot()).tasks.filter(t=>t.status==='finished').length,{timeout:40000}).toBe(3)
 s=await snapshot();expect(s.tasks.every(t=>t.platformCompletion==='complete')).toBe(true);expect(s.views).toHaveLength(0);expect(s.stats.playbackMs).toBeGreaterThan(s.stats.elapsedMs)
 await expect.poll(()=>app.evaluate(({webContents})=>webContents.getAllWebContents().length)).toBe(1)
 await recorder.getByRole('button',{name:'停止记录'}).click()
 await expect(recorder.getByText('记录已保存',{exact:false})).toBeVisible()
 const raw=await readFile(reportPath,'utf8'),rows=raw.trim().split('\n').map(line=>JSON.parse(line))
 expect(rows[0]).toMatchObject({kind:'header',fixture:true})
 const samples=rows.filter(r=>r.kind==='sample'),ended=rows.filter(r=>r.kind==='chapter-ended')
 expect(samples.some(sample=>sample.webContents===4&&sample.lanes.every((lane:{occupied:number})=>lane.occupied===1))).toBe(true)
 expect(samples.at(-1)).toMatchObject({webContents:1})
 expect(samples.at(-1).lanes.every((lane:{observedPlaybackMs:number})=>lane.observedPlaybackMs>0)).toBe(true)
 for(const platform of ['chaoxing','icourse','zhihuishu'])expect(ended.filter(event=>event.platform===platform).map(event=>event.chapter)).toEqual([1,2])
 expect(rows.at(-1)).toMatchObject({kind:'end',reason:'user',samples:samples.length})
 expect(raw).not.toMatch(/https:\/\/|测试课程|测试同学/);for(const id of ids)expect(raw).not.toContain(id)
 await command({type:'account.open',accountId:ids[0]})
 const other=await command({type:'account.add',platform:'chaoxing',label:'同平台第二账号'})
 await command({type:'account.open',accountId:other.id})
 const cookies=await app.evaluate(async(_electron,ids)=>{await new Promise<void>(resolve=>setImmediate(resolve));const t=(globalThis as any).__campusTest;return Promise.all(ids.map(async(id:string)=>{const a=t.store.accounts().find((a:any)=>a.id===id);const ses=t.runtime.getSession(a);return {id,cookies:await ses.cookies.get({name:'fixtureAccount'})}}))},[ids[0],other.id])
 expect(cookies[0].cookies[0].value).toBe(ids[0]);expect(cookies[1].cookies[0].value).toBe(other.id)
 const isolation=await app.evaluate(async()=>{await new Promise<void>(resolve=>setImmediate(resolve));const t=(globalThis as any).__campusTest;const a=t.store.accounts().at(-1);return t.runtime.contentsFor(a.id).executeJavaScript('({node:typeof require,bridge:typeof window.campus})')});expect(isolation).toEqual({node:'undefined',bridge:'undefined'})
 await command({type:'account.delete',accountId:other.id});expect((await snapshot()).accounts).toHaveLength(3)
 const kept=await app.evaluate(async(_e,id)=>{await new Promise<void>(resolve=>setImmediate(resolve));const t=(globalThis as any).__campusTest;return t.runtime.getSession(t.store.accounts().find((a:any)=>a.id===id)).cookies.get({name:'fixtureAccount'})},ids[0]);expect(kept[0].value).toBe(ids[0])
 await command({type:'settings.update',settings:{muteAll:true,reminderEnabled:true,reminderTime:'18:30'}})
 await app.close();await launch();s=await snapshot();expect(s.accounts).toHaveLength(3);expect(s.settings.muteAll).toBe(true);expect(s.tasks.filter(t=>t.status==='finished')).toHaveLength(3);expect(s.views).toHaveLength(0);expect(errors).toEqual([])
})

async function prepare(platform:'chaoxing'|'icourse'|'zhihuishu'='chaoxing',label='恢复测试 '+platform){
 const a=await command({type:'account.add',platform,label});await command({type:'account.open',accountId:a.id});await command({type:'courses.refresh',accountId:a.id});const c=(await snapshot()).courses.find(c=>c.accountId===a.id)!;await command({type:'course.chapters',courseId:c.id});const t=await command({type:'task.add',courseId:c.id,chapterIds:[]});return {a,c,t}
}
async function showManualPlaybackSurface(accountId:string){
 await app.evaluate(({BrowserWindow})=>{
  const window=BrowserWindow.getAllWindows().find(candidate=>candidate.getTitle()==='网课助手')
  if(!window)throw new Error('The application window was not found')
  if(window.isMinimized())window.restore()
  window.show();window.focus()
 })
 await expect.poll(async()=>app.evaluate(async({BrowserWindow},id)=>{
  await new Promise<void>(resolve=>setImmediate(resolve))
  const runtime=(globalThis as any).__campusTest.runtime,view=runtime.info().find((item:any)=>item.accountId===id)
  const contents=runtime.contentsFor(id),window=BrowserWindow.getAllWindows().find((candidate:any)=>candidate.getTitle()==='网课助手')
  const child=window?.contentView.children.find((item:any)=>item.webContents===contents),bounds=child?.getBounds()
  return {windowVisible:!!window?.isVisible()&&!window.isMinimized(),viewVisible:view?.visible,bounds:!!bounds&&bounds.width>0&&bounds.height>0}
 },accountId),{timeout:10000}).toMatchObject({windowVisible:true,viewVisible:true,bounds:true})
}
async function manualFixture(){
 const {a,t}=await prepare('chaoxing','手动播放夹具')
 const nav=page.getByRole('navigation',{name:'主导航'})
 await nav.getByRole('button',{name:'学习工作台',exact:true}).click()
 await command({type:'queue.start',platform:'chaoxing'})
 const offer=page.getByRole('button',{name:'准备手动播放',exact:true})
 const task=async()=>(await snapshot()).tasks.find(task=>task.id===t.id)
 async function arm(){
  await showManualPlaybackSurface(a.id)
  await expect(offer).toBeEnabled({timeout:10000})
  await offer.click()
  await expect(page.getByRole('status').filter({hasText:'请点击下方平台视频'})).toBeVisible({timeout:10000})
  expect((await task())?.status).toBe('attention')
 }
 return {a,t,task,nav,offer,arm}
}
async function fixturePlayerState(accountId:string){
 return app.evaluate(async(_e,id)=>{
  await new Promise<void>(resolve=>setImmediate(resolve))
  const wc=(globalThis as any).__campusTest.runtime.contentsFor(id)
  const frame=wc.mainFrame.framesInSubtree.find((f:any)=>f.url.endsWith('/fixture-player'))
  return frame?.executeJavaScript(`({document:performance.timeOrigin,clicked:document.body.dataset.clicked==='yes',paused:document.querySelector('video').paused,time:document.querySelector('video').currentTime})`)
 },accountId)
}
test('autoplay denial can hand off to a real click on the original iframe player',async({},testInfo)=>{
 const {a,t,task,arm}=await manualFixture()
 await resizeMainWindow(1080,720)
 const initial=await fixturePlayerState(a.id)
 expect(initial).toMatchObject({clicked:false,paused:true,time:0})
 await arm()
 expect(await fixturePlayerState(a.id)).toEqual(initial)
 await app.evaluate(async({BrowserWindow},id)=>{
  await new Promise<void>(resolve=>setImmediate(resolve))
  const window=BrowserWindow.getAllWindows().find(candidate=>candidate.getTitle()==='网课助手')
  if(!window)throw new Error('The application window was not found')
  if(window.isMinimized())window.restore()
  window.show();window.focus()
  const contents=(globalThis as any).__campusTest.runtime.contentsFor(id)
  contents.focus()
 },a.id)
 await expect.poll(async()=>app.evaluate(async({BrowserWindow},id)=>{
  await new Promise<void>(resolve=>setImmediate(resolve))
  const runtime=(globalThis as any).__campusTest.runtime,view=runtime.info().find((item:any)=>item.accountId===id)
  const contents=runtime.contentsFor(id),window=BrowserWindow.getAllWindows().find((candidate:any)=>candidate.getTitle()==='网课助手')
  const child=window?.contentView.children.find((item:any)=>item.webContents===contents),bounds=child?.getBounds()
  return {windowVisible:!!window?.isVisible()&&!window.isMinimized(),windowFocused:!!window?.isFocused(),contentsFocused:contents.isFocused(),viewVisible:view?.visible,bounds:!!bounds&&bounds.width>0&&bounds.height>0}
 },a.id)).toEqual({windowVisible:true,windowFocused:true,contentsFocused:true,viewVisible:true,bounds:true})
 const input=await app.evaluate(async({BrowserWindow},id)=>{
  await new Promise<void>(resolve=>setImmediate(resolve))
  const runtime=(globalThis as any).__campusTest.runtime,wc=runtime.contentsFor(id)
  if(!runtime.info().some((item:any)=>item.accountId===id&&item.visible))throw new Error('The platform page is not visible for manual playback')
  const frame=wc.mainFrame.framesInSubtree.find((f:any)=>f.url.endsWith('/fixture-player'))
  if(!frame)throw new Error('The fixture player frame was not found')
  // Native input uses the parent viewport, so both frame and button must be visible.
  await wc.executeJavaScript(`document.querySelector('iframe[title="测试播放器"]').scrollIntoView({block:'center',inline:'center',behavior:'instant'})`)
  await frame.executeJavaScript(`document.querySelector('button').scrollIntoView({block:'center',inline:'center',behavior:'instant'})`)
  await wc.executeJavaScript(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
  const outer=await wc.executeJavaScript(`document.querySelector('iframe[title="测试播放器"]').getBoundingClientRect().toJSON()`)
  const button=await frame.executeJavaScript(`document.querySelector('button').getBoundingClientRect().toJSON()`)
  const point={x:Math.round(outer.x+button.x+button.width/2),y:Math.round(outer.y+button.y+button.height/2)}
  const window=BrowserWindow.getAllWindows().find((candidate:any)=>candidate.getTitle()==='网课助手')
  if(!window)throw new Error('The application window was not found')
  if(!window.isVisible()||window.isMinimized())throw new Error('The platform page is not visible for manual playback')
  const child=window.contentView.children.find((view:any)=>view.webContents===wc),bounds=child?.getBounds()
  if(!bounds||bounds.width<1||bounds.height<1)throw new Error('The platform page has no visible bounds')
  const target=await frame.executeJavaScript(`(()=>{const r=document.querySelector('button').getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.id})()`)
  if(target!=='native-play')throw new Error('The trusted click target is not the fixture player button')
  const viewport=await wc.executeJavaScript(`({width:innerWidth,height:innerHeight,iframeHit:document.elementFromPoint(${point.x},${point.y})===document.querySelector('iframe[title="测试播放器"]')})`)
  const state={point,viewport,bounds,windowFocused:window.isFocused(),contentsFocused:wc.isFocused()}
  if(!state.windowFocused||!state.contentsFocused||!viewport.iframeHit||point.x<0||point.y<0||point.x>=viewport.width||point.y>=viewport.height)throw new Error('The native click target is not visible and focused: '+JSON.stringify(state))
  wc.sendInputEvent({type:'mouseMove',...point})
  wc.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point})
  wc.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point})
  return state
 },a.id)
 await testInfo.attach('manual-player-native-input',{body:JSON.stringify(input,null,2),contentType:'application/json'})
 await expect.poll(()=>fixturePlayerState(a.id)).toMatchObject({document:initial.document,clicked:true,paused:false})
 await expect.poll(task).toMatchObject({status:'running',playbackState:'playing',chapterIndex:0})
 expect((await task())!.currentTime).toBeGreaterThan(0)
 await expect(page.getByTestId('player-observation')).toContainText('播放器正在播放')
 expect((await snapshot()).views[0].manualPlayback).toBeUndefined()
 await command({type:'task.pause',taskId:t.id})
})
test('leaving the workbench or reloading the player invalidates an active handoff',async()=>{
 const {a,t,task,nav,offer,arm}=await manualFixture()
 await arm()
 await nav.getByRole('button',{name:'任务中心',exact:true}).click()
 await expect.poll(async()=>(await snapshot()).views[0]).toMatchObject({visible:false,manualPlayback:'available'})
 expect(await fixturePlayerState(a.id)).toMatchObject({clicked:false,paused:true,time:0})
 expect((await task())?.status).toBe('attention')
 await nav.getByRole('button',{name:'学习工作台',exact:true}).click()
 await expect(page.getByRole('alert')).toHaveCount(0)
 await arm()
 const previous=(await fixturePlayerState(a.id)).document
 await app.evaluate(async(_e,id)=>{
  await new Promise<void>(resolve=>setImmediate(resolve))
  const wc=(globalThis as any).__campusTest.runtime.contentsFor(id)
  const frame=wc.mainFrame.framesInSubtree.find((f:any)=>f.url.endsWith('/fixture-player'))
  await frame.executeJavaScript('location.reload()').catch(()=>{})
 },a.id)
 await expect.poll(async()=>(await snapshot()).views[0].manualPlayback).toBeUndefined()
 await expect.poll(async()=>(await fixturePlayerState(a.id))?.document).not.toBe(previous)
 await expect(offer).toHaveCount(0)
 expect((await task())?.status).toBe('attention')
 await command({type:'task.cancel',taskId:t.id})
})
test('an expired handoff keeps the workbench usable and never starts the queue',async()=>{
 const {a,task,offer,arm}=await manualFixture()
 await app.evaluate(async()=>{
  await new Promise<void>(resolve=>setImmediate(resolve))
  const runtime=(globalThis as any).__campusTest.runtime
  const wait=runtime.waitForManualPlay.bind(runtime)
  // Exercise the real timeout path without depending on visibility for 30 seconds in CI.
  runtime.waitForManualPlay=(task:Task)=>wait(task,3000)
 })
 await arm()
 await expect(page.getByRole('alert')).toContainText('未检测到原页播放',{timeout:10000})
 expect((await task())?.status).toBe('attention')
 expect(await fixturePlayerState(a.id)).toMatchObject({clicked:false,paused:true,time:0})
 await expect(offer).toBeEnabled()
 await arm()
 await page.getByRole('button',{name:'停止等待并暂停任务',exact:true}).click()
 await expect.poll(task).toMatchObject({status:'paused',chapterIndex:0})
 await expect(page.getByRole('heading',{name:'任务已保留，页面已释放'})).toBeVisible()
 await expect(page.getByRole('alert')).toHaveCount(0)
})
test('same-address reload invalidates an in-flight native player read',async()=>{
 const {a,t}=await prepare();await command({type:'queue.start',platform:'chaoxing'})
 const sourceUrl=await app.evaluate(async(_e,ids)=>{
  await new Promise<void>(resolve=>setImmediate(resolve))
  const test=(globalThis as any).__campusTest,wc=test.runtime.contentsFor(ids.accountId),task=test.store.tasks().find((task:any)=>task.id===ids.taskId)
  const original=wc.executeJavaScriptInIsolatedWorld.bind(wc)
  test.delayedRead={captured:false,navigated:false};let intercepted=false
  // Keep the real DOM result, delaying only its delivery to the main process.
  wc.executeJavaScriptInIsolatedWorld=(world:number,scripts:any[])=>{
   const result=original(world,scripts)
   if(world===1001&&!intercepted){
    intercepted=true
    return result.then((value:unknown)=>{test.delayedRead.captured=true;return new Promise(resolve=>{test.delayedRead.release=()=>resolve(value)})})
   }
   return result
  }
  test.delayedRead.result=test.runtime.observe(task).then((value:unknown)=>({value}),(error:Error)=>({error:error.message}))
  wc.once('did-start-navigation',()=>{test.delayedRead.navigated=true})
  return wc.getURL()
 },{accountId:a.id,taskId:t.id})
 await expect.poll(()=>app.evaluate(()=>(globalThis as any).__campusTest.delayedRead.captured)).toBe(true)
 await app.evaluate((_e,id)=>(globalThis as any).__campusTest.runtime.contentsFor(id).reload(),a.id)
 await expect.poll(()=>app.evaluate(()=>(globalThis as any).__campusTest.delayedRead.navigated)).toBe(true)
 const result=await app.evaluate(async()=>{const delayed=(globalThis as any).__campusTest.delayedRead;delayed.release();return delayed.result})
 expect(result.error).toContain('变化');expect(result.value).toBeUndefined()
 await expect.poll(()=>app.evaluate((_e,id)=>(globalThis as any).__campusTest.runtime.contentsFor(id).getURL(),a.id)).toBe(sourceUrl)
 expect((await snapshot()).tasks.find(task=>task.id===t.id)?.chapterIndex).toBe(0)
 await command({type:'task.cancel',taskId:t.id})
})
test('all six pages operate through the UI, with safe modals and native view lifecycle',async({},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));const nav=page.getByRole('navigation',{name:'主导航'});
 await nav.getByRole('button',{name:'账号管理',exact:true}).click();await page.getByTestId('add-account').click();await page.getByTestId('account-label').fill('我的测试账号');await page.getByRole('button',{name:'添加并打开登录'}).click();await expect(page.locator('h1')).toHaveText('学习工作台');await expect.poll(async()=>(await snapshot()).views.length).toBe(1)
 await expect(page.getByRole('button',{name:'打开学习通个人空间',exact:true})).toBeVisible();await expect(page.locator('.workbench-status')).toContainText('课表不是网课目录')
 await nav.getByRole('button',{name:'账号管理',exact:true}).click();await expect(page.getByRole('heading',{name:'我的测试账号',exact:true})).toBeVisible();await page.screenshot({path:testInfo.outputPath('02-accounts.png')});
 await page.getByRole('button',{name:'修改账号备注'}).click();await page.getByRole('textbox').fill('我的课程账号');await page.getByRole('button',{name:'保存备注'}).click();await expect(page.getByRole('heading',{name:'我的课程账号',exact:true})).toBeVisible()
 await nav.getByRole('button',{name:'我的课程',exact:true}).click();await page.getByRole('button',{name:'刷新所选账号'}).click();await expect(page.getByRole('button',{name:'选择章节'})).toBeVisible();await page.screenshot({path:testInfo.outputPath('03-courses.png')});
 await page.getByRole('button',{name:'选择章节'}).click();await expect(page.getByRole('button',{name:'加入学习队列'})).toBeVisible();await expect.poll(async()=>(await snapshot()).views.some(v=>v.visible)).toBe(false);await page.screenshot({path:testInfo.outputPath('04-chapters.png')});await page.getByRole('button',{name:'加入学习队列'}).click()
 await nav.getByRole('button',{name:'任务中心',exact:true}).click();await page.getByRole('button',{name:'启动队列'}).first().click();await expect(page.getByRole('button',{name:'暂停任务'})).toBeVisible();await page.getByRole('button',{name:'暂停任务'}).click();await expect(page.getByRole('button',{name:'确认恢复'})).toBeVisible();await page.screenshot({path:testInfo.outputPath('05-tasks.png')});
 await command({type:'course.open',courseId:(await snapshot()).tasks[0].courseId})
 await page.getByRole('button',{name:'确认恢复'}).click();await expect.poll(async()=>(await snapshot()).tasks[0]?.status).toBe('running');await page.getByRole('button',{name:'查看平台页面'}).click();await expect(page.locator('h1')).toHaveText('学习工作台');await expect.poll(async()=>(await snapshot()).views.some(v=>v.visible)).toBe(true);await expect(page.locator('.address-pill')).toContainText('任务页面');
 await expect(page.getByRole('complementary',{name:'当前任务章节列表'})).toBeVisible();await expect(page.locator('#workbench-chapters li')).toHaveCount(2);await expect(page.locator('#workbench-chapters li[aria-current="step"]')).toContainText('视频 1');
 const beforeBounds=await page.getByTestId('browser-host').boundingBox();await page.getByRole('button',{name:'收起章节',exact:true}).click();await expect(page.getByRole('complementary',{name:'当前任务章节列表'})).toHaveCount(0);await expect.poll(async()=>(await page.getByTestId('browser-host').boundingBox())!.width).toBeGreaterThan(beforeBounds!.width);await page.getByRole('button',{name:'展开章节',exact:true}).click();await expect(page.locator('#workbench-chapters li')).toHaveCount(2);
 await page.screenshot({path:testInfo.outputPath('06-workbench.png')})
 await expect.poll(async()=>(await snapshot()).tasks[0].playbackState).toBe('playing');
 await app.evaluate(({BrowserWindow})=>{const window=BrowserWindow.getAllWindows().find(candidate=>candidate.getTitle()==='网课助手');if(!window)throw new Error('The application window was not found');window.show();window.focus();window.maximize()});await expect.poll(()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(window=>window.getTitle()==='网课助手')?.isMaximized())).toBe(true)
 await resizeMainWindow(1080,720);await expect.poll(async()=>page.evaluate(()=>window.innerWidth)).toBeLessThan(1100);await expect.poll(async()=>{
  const host=await page.getByTestId('browser-host').boundingBox(),outline=await page.locator('#workbench-chapters').boundingBox();return !!host&&!!outline&&host.width>400&&host.x+host.width<=outline.x+2;
 }).toBe(true);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 await expect.poll(async()=>app.evaluate(async({BrowserWindow})=>{await new Promise<void>(resolve=>setImmediate(resolve));const t=(globalThis as any).__campusTest;const w=BrowserWindow.getAllWindows()[0];const active=t.store.tasks().find((t:any)=>t.status==='running');const wc=t.runtime.contentsFor(active.accountId);const child=w.contentView.children.find((v:any)=>v.webContents===wc);const b=child?.getBounds();return !!b&&b.width>400&&b.x+b.width<850})).toBe(true);
 await resizeMainWindow(1340,880)


 const id=(await snapshot()).tasks[0].id;await page.getByRole('button',{name:'在工作台暂停任务',exact:true}).click();await expect(page.getByRole('heading',{name:'任务已保留，页面已释放'})).toBeVisible();await expect(page.locator('#workbench-chapters li')).toHaveCount(2);expect((await snapshot()).views).toHaveLength(0);await command({type:'course.open',courseId:(await snapshot()).tasks.find(t=>t.id===id)!.courseId});await nav.getByRole('button',{name:'任务中心',exact:true}).click();await page.getByRole('button',{name:'确认恢复'}).click();await expect.poll(async()=>(await snapshot()).tasks.find(t=>t.id===id)?.status).toBe('running');await page.getByRole('button',{name:'查看平台页面'}).click();await expect(page.locator('h1')).toHaveText('学习工作台');await expect(page.locator('.address-pill')).toContainText('任务页面');await expect(page.getByTestId('player-observation')).toContainText('播放器正在播放');await command({type:'task.pause',taskId:id});await nav.getByRole('button',{name:'记录与设置',exact:true}).click();await page.screenshot({path:testInfo.outputPath('07-settings.png')});
 await resizeMainWindow(1080,720);await page.screenshot({path:testInfo.outputPath('08-small-window.png')});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);expect(errors).toEqual([])
})
test('login expiry pauses only one lane; sleep and abrupt exit require confirmation',async()=>{
 const first=await prepare(),second=await prepare('icourse');await command({type:'queue.start',platform:'chaoxing'});await command({type:'queue.start',platform:'icourse'});
 await app.evaluate(async(_e,id)=>{await new Promise<void>(resolve=>setImmediate(resolve));const t=(globalThis as any).__campusTest;const wc=t.runtime.contentsFor(id);const inject=()=>wc.executeJavaScript('(()=>{const el=document.createElement("input");el.type="password";document.body.prepend(el)})()');(wc as any).__testInject=inject;wc.on('dom-ready',inject);await inject()},first.a.id)
 await expect.poll(async()=>(await snapshot()).tasks.find(t=>t.id===first.t.id)?.status).toBe('attention');expect((await snapshot()).tasks.find(t=>t.id===second.t.id)?.status).toBe('running')
 await command({type:'task.resume',taskId:first.t.id});expect((await snapshot()).tasks.find(t=>t.id===first.t.id)?.status).toBe('attention')
 // Human resolves the login challenge; restoring never seeks to an old saved time.
 await app.evaluate(async(_e,id)=>{await new Promise<void>(resolve=>setImmediate(resolve));const t=(globalThis as any).__campusTest;const wc=t.runtime.contentsFor(id);wc.removeListener('dom-ready',(wc as any).__testInject);await wc.executeJavaScript('document.querySelector("input")?.remove()')},first.a.id);await command({type:'task.resume',taskId:first.t.id});
 const startRecord=async(name:string)=>{
  const path=join(data,name+'.jsonl')
  await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath})},path)
  await command({type:'stability.start'})
  await expect.poll(async()=>await readFile(path,'utf8')).toContain('"kind":"sample"')
  return async()=> (await readFile(path,'utf8')).trim().split('\n').map(line=>JSON.parse(line))
 }
 const sleepRows=await startRecord('sleep')
 await app.evaluate(async()=>{await new Promise<void>(resolve=>setImmediate(resolve));const t=(globalThis as any).__campusTest;t.suspend()});await expect.poll(async()=>(await snapshot()).tasks.filter(t=>t.status==='recoverable').length).toBe(2);expect((await snapshot()).views).toHaveLength(0)
 await expect.poll(async()=>(await snapshot()).stability?.phase).toBe('saved')
 expect((await sleepRows()).at(-1)).toMatchObject({kind:'end',reason:'suspend'})
 await app.evaluate(async()=>{await new Promise<void>(resolve=>setImmediate(resolve));(globalThis as any).__campusTest.resume()});expect((await snapshot()).tasks.filter(t=>t.status==='running')).toHaveLength(0)
 await command({type:'course.open',courseId:first.c.id})
 await command({type:'task.resume',taskId:first.t.id})
 const abruptRows=await startRecord('abrupt')
 await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await launch();const s=await snapshot();expect(s.tasks.find(t=>t.id===first.t.id)?.status).toBe('recoverable');expect(s.views).toHaveLength(0)
 expect(s.stability?.phase).toBe('idle')
 const partial=await abruptRows()
 expect(partial[0]).toMatchObject({kind:'header',fixture:true})
 expect(partial.some(row=>row.kind==='sample')).toBe(true)
 expect(partial.some(row=>row.kind==='end')).toBe(false)
 const quitRows=await startRecord('quit')
 await app.close();await launch()
 expect((await quitRows()).at(-1)).toMatchObject({kind:'end',reason:'quit'})
})
test('rejects forbidden commands and navigation; clearing an account cascades its rows only',async()=>{
 const {a,t}=await prepare();await command({type:'queue.start',platform:'chaoxing'});await command({type:'task.pause',taskId:t.id});await command({type:'account.open',accountId:a.id});
 // Synthetic navigation regression only: never confirms a real QR login.
 const loginReturn=await app.evaluate(async(_e,id)=>{await new Promise<void>(resolve=>setImmediate(resolve));const wc=(globalThis as any).__campusTest.runtime.contentsFor(id);return new URL(wc.getURL()).searchParams.get('refer')},a.id)
 expect(loginReturn).toBe(platformOf('chaoxing').courses)
 await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'学习工作台',exact:true}).click()
 await page.getByRole('button',{name:'手机已确认，核对登录',exact:true}).click()
 await expect.poll(async()=>app.evaluate(async(_e,id)=>{await new Promise<void>(resolve=>setImmediate(resolve));return (globalThis as any).__campusTest.runtime.contentsFor(id).getURL()},a.id)).toBe(loginReturn)
 await expect(page.getByRole('button',{name:'手机已确认，核对登录',exact:true})).toHaveCount(0)
 expect((await snapshot()).notices.some(n=>n.body.includes('阻止'))).toBe(false)
 await app.evaluate(async(_e,id)=>{await new Promise<void>(resolve=>setImmediate(resolve));await (globalThis as any).__campusTest.runtime.contentsFor(id).executeJavaScript('location.href="http://i.mooc.chaoxing.com/space/index"')},a.id)
 await expect.poll(async()=>(await snapshot()).notices.some(n=>n.body.includes('阻止'))).toBe(true)
 await command({type:'data.clear-history'})
 const invalid=await page.evaluate(()=>window.campus.command({type:'execute',script:'require("fs")'} as any));expect(invalid.ok).toBe(false)
 const bad=await page.evaluate(()=>window.campus.command({type:'account.add',platform:'chaoxing',label:'x',extra:'y'} as any));expect(bad.ok).toBe(false)
 await app.evaluate(async(_e,id)=>{await new Promise<void>(resolve=>setImmediate(resolve));const t=(globalThis as any).__campusTest;await t.runtime.contentsFor(id).executeJavaScript('location.href="https://example.com/forbidden"')},a.id)
 await expect.poll(async()=>(await snapshot()).notices.some(n=>n.body.includes('阻止'))).toBe(true)
 // Read the runtime's redacted view metadata without entering SQLite from the inspector callback.
 const url=await app.evaluate((_e,id)=>(globalThis as any).__campusTest.runtime.info().find((v:any)=>v.accountId===id)?.url,a.id);expect(url).toContain('chaoxing.com');expect(url).not.toContain('example.com')
 const keep=await prepare('icourse');await command({type:'account.delete',accountId:a.id});let s=await snapshot();expect(s.tasks.some(task=>task.accountId===a.id)).toBe(false);expect(s.courses.some(c=>c.accountId===a.id)).toBe(false);expect(s.accounts.some(acc=>acc.id===keep.a.id)).toBe(true)
 await command({type:'task.cancel',taskId:keep.t.id});await command({type:'data.clear-history'});s=await snapshot();expect(s.tasks).toHaveLength(0);expect(s.accounts).toHaveLength(1);expect(s.notices).toHaveLength(0)
})

test('deleting a queued account preserves another account automatic queue progression',async()=>{
 const first=await prepare(),queued=await prepare(),next=await prepare(),last=await prepare();
 await command({type:'queue.start',platform:'chaoxing'});
 await command({type:'account.delete',accountId:queued.a.id});
 let s=await snapshot();expect(s.accounts.some(a=>a.id===queued.a.id)).toBe(false);expect(s.tasks.some(t=>t.id===queued.t.id)).toBe(false);expect(s.views[0].accountId).toBe(first.a.id);
 await expect.poll(async()=>(await snapshot()).tasks.find(t=>t.id===next.t.id)?.status,{timeout:35000}).toBe('running');
 s=await snapshot();expect(s.tasks.find(t=>t.id===first.t.id)?.status).toBe('finished');expect(s.views).toHaveLength(1);expect(s.views[0].accountId).toBe(next.a.id);
 const cookies=await app.evaluate(async(_e,id)=>{await new Promise<void>(resolve=>setImmediate(resolve));return (globalThis as any).__campusTest.runtime.contentsFor(id).session.cookies.get({name:'fixtureAccount'})},next.a.id);expect(cookies.some((c:any)=>c.value===next.a.id)).toBe(true);
 await command({type:'account.delete',accountId:next.a.id});s=await snapshot();expect(s.views).toHaveLength(1);expect(s.views[0].accountId).toBe(last.a.id);expect(s.tasks.find(t=>t.id===last.t.id)?.status).toBe('running');expect(s.accounts.some(a=>a.id===first.a.id)).toBe(true);await command({type:'account.delete',accountId:last.a.id});expect((await snapshot()).views).toHaveLength(0);
 await expect.poll(async()=>app.evaluate(({webContents})=>webContents.getAllWebContents().length)).toBe(1)
})
