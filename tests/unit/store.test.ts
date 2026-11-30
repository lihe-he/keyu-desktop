import { it,expect,beforeAll,afterAll } from 'vitest'
import { mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,rmdirSync,existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require=createRequire(import.meta.url)
let result:any
let testDirectory:string|undefined
let testBaseCreated=false
beforeAll(()=>{
 const base=join(process.cwd(),'.test-data');testBaseCreated=!existsSync(base);mkdirSync(base,{recursive:true});const dir=testDirectory=mkdtempSync(join(base,'store-'));mkdirSync(join(dir,'main','core'),{recursive:true});mkdirSync(join(dir,'shared'))
 for(const [src,dest] of [['src/main/store.ts','main/store.cjs'],['src/main/core/security.ts','main/core/security.js'],['src/shared/contracts.ts','shared/contracts.js'],['src/shared/platforms.ts','shared/platforms.js']])writeFileSync(join(dir,dest),ts.transpileModule(readFileSync(src,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)
 writeFileSync(join(dir,'run.cjs'),String.raw`
const {Store}=require('./main/store.cjs')
const Database=require('better-sqlite3')
const path=require('node:path')
const file=path.join(__dirname,'sample.sqlite3')
let store=new Store(file)
const a={id:'a',platform:'chaoxing',label:'学生',createdAt:1,loginStatus:'unknown'},b={...a,id:'b'}
store.saveAccount(a);store.saveAccount(b)
const c={id:'c',accountId:'a',platform:'chaoxing',title:'课程',url:'https://i.chaoxing.com/course?id=1',completion:'unknown',updatedAt:1}
store.saveCourses([c])
const t={id:'t',accountId:'a',platform:'chaoxing',courseId:'c',status:'finished',position:1,createdAt:1}
store.saveTask(t);store.addInterval({taskId:'t',platform:'chaoxing',start:1,end:5});store.saveSettings({...store.settings(),muteAll:true});store.saveNotice({id:'n',createdAt:2,read:false,body:'test',title:'test',level:'info'});store.readNotices()
 store.addInterval({taskId:'t',platform:'chaoxing',start:100,end:999});store.addInterval({taskId:'t',platform:'chaoxing',start:900,end:1000});store.addInterval({taskId:'t',platform:'chaoxing',start:999,end:1001});store.addInterval({taskId:'t',platform:'chaoxing',start:1000,end:1002});store.pruneIntervalsBefore(1000);store.addInterval({taskId:'t',platform:'chaoxing',start:1002,end:1003});store.pruneIntervalsBefore(Infinity)
 store.log('task-added',{taskId:'task-secret',platform:'chaoxing',title:'private course title',url:'https://example.test/?token=private'});const writtenLogs=JSON.stringify(store.logs())
let fk=false;try{store.saveCourses([{...c,id:'bad',accountId:'missing'}])}catch{fk=true}
store.close();store=new Store(file)
 const logDb=new Database(file);logDb.prepare('INSERT INTO logs(created_at,event,payload) VALUES(?,?,?)').run(3,'bad event',JSON.stringify({taskId:'old-secret',title:'old private title',url:'https://example.test/?password=private'}));logDb.close();const readLogs=JSON.stringify(store.logs())
 const out={reopen:{accounts:store.accounts().length,courses:store.courses().length,tasks:store.tasks().length,intervals:store.intervals(1000).length,mute:store.settings().muteAll,read:store.notices()[0].read},pruned:store.intervals(0).map(i=>[i.start,i.end]),fk,logSafe:{write:!writtenLogs.includes('task-secret')&&!writtenLogs.includes('private course title')&&!writtenLogs.includes('private'),read:!readLogs.includes('old-secret')&&!readLogs.includes('old private title')&&!readLogs.includes('private'),event:readLogs.includes('unknown')}}
store.removeAccount('a');out.cascade={accounts:store.accounts().map(a=>a.id),courses:store.courses().length,tasks:store.tasks().length,intervals:store.intervals(0).length}
store.saveTask({...t,id:'hold',accountId:'b',status:'paused'});store.saveTask({...t,id:'done',accountId:'b'});store.clearHistory();out.clear={tasks:store.tasks().map(t=>t.id),notices:store.notices().length,accounts:store.accounts().length};store.close()
const legacyFile=path.join(__dirname,'legacy.sqlite3')
let legacyStore=new Store(legacyFile);legacyStore.saveAccount(a);legacyStore.close()
let db=new Database(legacyFile)
const chapter={id:'chapter',courseId:'c',title:'视频',url:'https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301&enc=synthetic-context#route?cookie=synthetic-cookie&passwd=synthetic-passwd&signature=synthetic-signature&access_key=synthetic-access&auth_key=synthetic-auth',kind:'video',locked:false,completion:'unknown',target:{selector:'.chapter_item',text:'视频',index:0,frameUrl:'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101&enc=synthetic-context#route?cookie=synthetic-cookie&passwd=synthetic-passwd&signature=synthetic-signature&access_key=synthetic-access&auth_key=synthetic-auth',targetSecret:'target-secret'},chapterSecret:'chapter-secret'}
const legacy={id:'legacy',accountId:'a',platform:'chaoxing',courseId:'c',title:'旧任务',chapterIds:['chapter'],chapters:[chapter],chapterIndex:0,status:'paused',position:1,createdAt:1,legacySecret:'task-secret'}
db.prepare('INSERT INTO tasks VALUES(?,?,?)').run(legacy.id,legacy.accountId,JSON.stringify(legacy));db.close()
legacyStore=new Store(legacyFile)
const safe=legacyStore.tasks()[0]
db=new Database(legacyFile);const payload=db.prepare('SELECT payload FROM tasks WHERE id=?').get('legacy').payload;db.close()
out.legacy={task:safe,chapter:safe.chapters[0],payloadContainsContext:/synthetic-context|synthetic-cookie|synthetic-passwd|synthetic-signature|synthetic-access|synthetic-auth|task-secret|chapter-secret|target-secret|enc=/.test(payload)}
legacyStore.close()
db=new Database(file);out.version=db.pragma('user_version',{simple:true});db.pragma('user_version=99');db.close()
try{new Store(file);out.forward=false}catch{out.forward=true}
db=new Database(file);out.forwardPreserved=db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;db.close()
console.log(JSON.stringify(out))
`)
 const child=spawnSync(require('electron'),[join(dir,'run.cjs')],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:12000});if(child.status!==0)throw new Error(child.stderr||String(child.error));result=JSON.parse(child.stdout.trim())
})
afterAll(()=>{if(testDirectory)rmSync(testDirectory,{recursive:true,force:true});if(testBaseCreated)try{rmdirSync(join(process.cwd(),'.test-data'))}catch{}})
it('migrates the SQLite schema to v1',()=>expect(result.version).toBe(1))
it('reopens persisted accounts courses tasks intervals settings and notices',()=>expect(result.reopen).toEqual({accounts:2,courses:1,tasks:1,intervals:3,mute:true,read:true}))
it('prunes ended intervals while preserving midnight-crossing, today, and invalid-cutoff intervals',()=>expect(result.pruned).toEqual([[999,1001],[1000,1002],[1002,1003]]))
it('enforces account foreign keys',()=>expect(result.fk).toBe(true))
it('sanitizes log payloads when writing and reading legacy rows',()=>expect(result.logSafe).toEqual({write:true,read:true,event:true}))
it('deleting one account cascades only its own records',()=>expect(result.cascade).toEqual({accounts:['b'],courses:0,tasks:0,intervals:0}))
it('clearing history preserves unfinished tasks and accounts',()=>expect(result.clear).toEqual({tasks:['hold'],notices:0,accounts:1}))
it('removes temporary chapter context from legacy tasks and stored SQLite payloads',()=>{
 expect(result.legacy.chapter.url).toBe('https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301')
 expect(result.legacy.chapter.target.frameUrl).toBe('https://mooc1-2.chaoxing.com/mooc-ans/mycourse/studentcourse?courseid=101')
 expect(result.legacy.payloadContainsContext).toBe(false)
 expect(result.legacy.chapter).not.toHaveProperty('chapterSecret')
 expect(result.legacy.chapter.target).not.toHaveProperty('targetSecret')
 expect(result.legacy.task).not.toHaveProperty('legacySecret')
})
it('refuses a newer database version without destroying it',()=>{expect(result.forward).toBe(true);expect(result.forwardPreserved).toBe(1)})
