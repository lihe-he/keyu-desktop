import { chapterIdentityUrl, isPersistableCourseUrl, courseIdentityUrl, coursePageIdentity } from '../../src/main/core/security'
import { describe,it,expect } from 'vitest'
import { isAllowedUrl,isAuthenticationUrl,partitionFor,trustedSender,safeUrl,redact } from '../../src/main/core/security'
import { commandSchema } from '../../src/shared/validation'
import { platformOf } from '../../src/shared/platforms'
describe('authentication window routing',()=>{
 it.each([['chaoxing','https://passport2.chaoxing.com/login'],['icourse','https://reg.163.com/login'],['icourse','https://passport.163.com/login'],['zhihuishu','https://login.zhihuishu.com/']] as const)('recognizes the %s authentication host %#',(platform,url)=>expect(isAuthenticationUrl(platform,url)).toBe(true))
 it.each([['chaoxing','https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=101'],['chaoxing','https://i.chaoxing.com/'],['icourse','https://www.icourse163.org/learn/COURSE-101'],['zhihuishu','https://study.zhihuishu.com/learning/videoList?courseId=101'],['chaoxing','http://passport2.chaoxing.com/login'],['chaoxing','https://passport2.chaoxing.com.evil.test/login']] as const)('keeps a normal or rejected destination out of login windows %#',(platform,url)=>expect(isAuthenticationUrl(platform,url)).toBe(false))
})
describe('strict navigation policy',()=>{
 it('uses an explicit HTTPS course return for the official Chaoxing QR login',()=>{
  const platform=platformOf('chaoxing'),login=new URL(platform.home)
  expect(login.origin+login.pathname).toBe('https://passport2.chaoxing.com/login')
  expect(login.searchParams.get('refer')).toBe(platform.courses)
  expect(isAllowedUrl('chaoxing',login.searchParams.get('refer')!)).toBe(true)
  expect(isAllowedUrl('chaoxing','http://i.mooc.chaoxing.com/space/index')).toBe(false)
 })
 it.each(['https://i.chaoxing.com/','https://passport2.chaoxing.com/login','https://foo.chaoxing.net/'])('allows actual platform hosts %s',url=>expect(isAllowedUrl('chaoxing',url)).toBe(true))
 it.each(['http://i.chaoxing.com/','https://chaoxing.com.evil.test','https://evilchaoxing.com','https://evil.test/?next=chaoxing.com','javascript:alert(1)','file:///C:/secret','https://u:p@chaoxing.com','https://chaoxing.com:8443','data:text/html,test','not a url'])('rejects unsafe navigation %s',url=>expect(isAllowedUrl('chaoxing',url)).toBe(false))
 it('rejects another platform in an existing session',()=>expect(isAllowedUrl('icourse','https://i.chaoxing.com')).toBe(false))
 it('sessions differ by both account and platform',()=>{expect(partitionFor('chaoxing','a')).not.toBe(partitionFor('chaoxing','b'));expect(partitionFor('chaoxing','a')).not.toBe(partitionFor('icourse','a'));expect(partitionFor('chaoxing','a')).toMatch(/^persist:/)})
 it('never shows query tokens or path account IDs in its URL label',()=>expect(safeUrl('https://i.chaoxing.com/users/123?token=secret#value')).toBe('https://i.chaoxing.com/[path-redacted]'))
 it('redacts credential values from errors without matching words that contain a parameter name',()=>{
  const text=redact('token=abc password=123 密码=测试 https://site.example/?ticket=secret')
  expect(text).not.toContain('abc');expect(text).not.toContain('123');expect(text).not.toContain('测试');expect(text).not.toContain('secret')
  expect(redact('silence=public')).toBe('silence=public')
 })
})
describe('IPC trust boundary',()=>{
 const file='file:///D:/app/index.html'
 it('only trusts the exact local main renderer',()=>expect(trustedSender(1,1,true,file,file)).toBe(true))
 it('rejects a same-url popup',()=>expect(trustedSender(2,1,true,file,file)).toBe(false))
 it('rejects iframes even with the right URL and contents',()=>expect(trustedSender(1,1,false,file,file)).toBe(false))
 it('rejects remote pages and untrusted dev-server paths',()=>{expect(trustedSender(1,1,true,'https://i.chaoxing.com',file)).toBe(false);expect(trustedSender(1,1,true,'http://localhost:5173/evil','http://localhost:5173/')).toBe(false)})
 it('accepts an explicit bounded operation',()=>expect(commandSchema.safeParse({type:'task.pause',taskId:'a'}).success).toBe(true))
 it.each([{type:'eval',code:'process.exit()'},{type:'account.add',platform:'evil',label:'name'},{type:'account.add',platform:'chaoxing',label:' '},{type:'settings.update',settings:{reminderTime:'25:99'}},{type:'settings.update',settings:{breakMinutes:0}},{type:'settings.update',settings:{lastReminderDate:'fake'}},{type:'view.show',platform:'chaoxing',bounds:{x:-2,y:0,width:10,height:10}},{type:'task.pause',taskId:'a',script:'evil'}])('rejects invalid or overprivileged request %#',command=>expect(commandSchema.safeParse(command).success).toBe(false))
})

describe('credential-bearing course addresses never reach storage',()=>{
 it.each(['access_token=secret','ticket=secret','authorization=secret','signature=secret','sessionId=secret','ckenc=secret','space_token=secret','enc=synthetic-context','oldenc=synthetic-context','stuenc=synthetic-context','enc%ZZ=synthetic-context'])('rejects %s',query=>expect(isPersistableCourseUrl('chaoxing','https://i.chaoxing.com/course?'+query)).toBe(false))
 it('allows ordinary course identifiers',()=>expect(isPersistableCourseUrl('chaoxing','https://i.chaoxing.com/course?courseId=123&chapterId=456')).toBe(true))
 it.each(['token=secret','enc=synthetic-context','oldenc=synthetic-context','stuenc=synthetic-context'])('rejects credential fragments containing %s',fragment=>expect(isPersistableCourseUrl('chaoxing','https://i.chaoxing.com/course#'+fragment)).toBe(false))
 it('limits Chaoxing-specific context filtering to Chaoxing and matches exact hash parameters',()=>{
  expect(isPersistableCourseUrl('icourse','https://www.icourse163.org/learn/COURSE-101?enc=public-course-id')).toBe(true)
  expect(isPersistableCourseUrl('chaoxing','https://i.chaoxing.com/course#silence=public')).toBe(true)
 })
 it('creates comparison-only chapter identities without temporary context parameters',()=>{
  const raw='https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301&enc=synthetic&oldenc=synthetic&stuenc=synthetic&token=secret'
  const identity=chapterIdentityUrl('chaoxing',raw)
  expect(identity).toBe('https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301')
  expect(identity).not.toMatch(/enc|token|synthetic|secret/)
  expect(isPersistableCourseUrl('chaoxing',raw)).toBe(false)
  expect(chapterIdentityUrl('chaoxing','https://mooc1-2.chaoxing.com/lesson#lesson?signature=synthetic')).toBe('https://mooc1-2.chaoxing.com/lesson')
  expect(isPersistableCourseUrl('chaoxing','https://mooc1-2.chaoxing.com/lesson#lesson?signature=synthetic')).toBe(false)
  expect(chapterIdentityUrl('chaoxing','https://evil.example.test/course?enc=synthetic')).toBeNull()
 })
 it('removes JWT-shaped chapter credentials before rejecting unsafe remnants',()=>{
  const jwt='abcdefghijklmnop.qrstuvwxyzabcdef.ghijklmnopqrstuv'
  expect(chapterIdentityUrl('chaoxing',`https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301&enc=${jwt}`)).toBe('https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301')
  expect(chapterIdentityUrl('chaoxing',`https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&knowledgeid=301&ref=${jwt}`)).toBeNull()
 })
 it('removes an encoded equals credential key and rejects malformed query keys',()=>{
  const encoded='https://mooc1-2.chaoxing.com/lesson?courseid=101&enc%3Dsynthetic-context&knowledgeid=301'
  const doubleEncoded='https://mooc1-2.chaoxing.com/lesson?courseid=101&enc%253Dsynthetic-context&knowledgeid=301'
  const malformed='https://mooc1-2.chaoxing.com/lesson?courseid=101&enc%ZZ=synthetic-context'
  const malformedEncoded='https://mooc1-2.chaoxing.com/lesson?courseid=101&enc%25ZZ=synthetic-context'
  const fourLayer='https://mooc1-2.chaoxing.com/lesson?courseid=101&enc%2525253Dsynthetic-context&knowledgeid=301'
  expect(isPersistableCourseUrl('chaoxing',encoded)).toBe(false)
  expect(chapterIdentityUrl('chaoxing',encoded)).toBe('https://mooc1-2.chaoxing.com/lesson?courseid=101&knowledgeid=301')
  expect(isPersistableCourseUrl('chaoxing',doubleEncoded)).toBe(false)
  expect(chapterIdentityUrl('chaoxing',doubleEncoded)).toBe('https://mooc1-2.chaoxing.com/lesson?courseid=101&knowledgeid=301')
  expect(chapterIdentityUrl('chaoxing',malformed)).toBeNull()
  expect(isPersistableCourseUrl('chaoxing',malformedEncoded)).toBe(false)
  expect(chapterIdentityUrl('chaoxing',malformedEncoded)).toBeNull()
  expect(isPersistableCourseUrl('chaoxing',fourLayer)).toBe(false)
  expect(chapterIdentityUrl('chaoxing',fourLayer)).toBe('https://mooc1-2.chaoxing.com/lesson?courseid=101&knowledgeid=301')
 })
 it.each([
  '#route?enc=synthetic-context',
  '#/lesson?oldenc=synthetic-context',
  '#route?stuenc=synthetic-context',
  '#route?enc%3Dsynthetic-context',
  '#route?token=synthetic-context',
  '#route?%65nc%3Dsynthetic-context',
  '#route?enc%253Dsynthetic-context',
  '#route?%65nc%ZZ=synthetic-context',
  '#route?enc%25ZZ=synthetic-context',
  '#route%3Fenc%3Dsynthetic-context',
  '#route%253Fenc%253Dsynthetic-context'
 ])('rejects temporary credentials in fragment routes: %s',hash=>{
  const raw=`https://mooc1-2.chaoxing.com/lesson${hash}`
  expect(isPersistableCourseUrl('chaoxing',raw)).toBe(false)
  expect(chapterIdentityUrl('chaoxing',raw)).toBe('https://mooc1-2.chaoxing.com/lesson')
 })
 it('clears mixed public and sensitive fragment parameters from comparison identities',()=>{
  const raw='https://mooc1-2.chaoxing.com/lesson#route?tab=video&enc=synthetic-context'
  expect(isPersistableCourseUrl('chaoxing',raw)).toBe(false)
  expect(chapterIdentityUrl('chaoxing',raw)).toBe('https://mooc1-2.chaoxing.com/lesson')
 })
 it('preserves malformed ordinary fragments that are not parameter strings',()=>{
  const raw='https://mooc1-2.chaoxing.com/lesson#lesson%ZZ'
  expect(isPersistableCourseUrl('chaoxing',raw)).toBe(true)
  expect(chapterIdentityUrl('chaoxing',raw)).toBe(raw)
 })
})

describe('v24 directory course identity',()=>{
 const base='https://v24.chaoxing.com/courselist/opencoursenewfy?role=3&courseId=101&clazzId=201&cpi=301'
 it('keeps only course identifiers; rotating signatures have the same identity',()=>{
  expect(courseIdentityUrl('chaoxing',base+'&ckenc=synthetic-first')).toBe(base)
  expect(courseIdentityUrl('chaoxing',base+'&ckenc=synthetic-second')).toBe(base)
  expect(isPersistableCourseUrl('chaoxing',base)).toBe(true)
 })
 it.each([base+'&space_token=synthetic',base+'&unexpected=value',base+'&courseId=102',base+'#ckenc=synthetic',base.replace('role=3','role=1'),base.replace('courseId=101','courseId=bad'),base.replace('&cpi=301','')])('rejects ambiguous or unsupported identities %#',url=>expect(courseIdentityUrl('chaoxing',url)).toBeNull())
 it('does not strip signatures from other platforms or paths',()=>{
  expect(courseIdentityUrl('icourse',base+'&ckenc=synthetic')).toBeNull()
  expect(courseIdentityUrl('chaoxing',base.replace('opencoursenewfy','other')+'&ckenc=synthetic')).toBeNull()
 })
 it('redacts signatures and course context from error messages',()=>{
  for(const value of ['ckenc=synthetic-signature','enc=synthetic-context','oldenc=synthetic-context','stuenc=synthetic-context'])expect(redact(value)).not.toContain('synthetic-')
 })
})

describe('visible course page identity',()=>{
 const selected='https://v24.chaoxing.com/courselist/opencoursenewfy?role=3&courseId=101&clazzId=201&cpi=301'
 const page='https://mooc1-2.chaoxing.com/mooc-ans/mycourse/stu?courseid=101&clazzid=201&cpi=301&enc=synthetic-context&pageHeader=1'
 it.each([
  page,
  'https://mooc1-2.chaoxing.com/mycourse/studentstudy?chapterId=401&courseId=101&clazzid=201&cpi=301&mooc2=1',
  'https://mooc1-2.chaoxing.com/mooc-ans/knowledge/cards?courseid=101&clazzid=201&knowledgeid=401',
  'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/stu?courseid=101&clazzid=201&pageHeader=1'
 ])('matches a current Chaoxing course page through its identifiers: %s',url=>expect(coursePageIdentity('chaoxing',selected,url)).toBe('same'))
 it.each([
  page.replace('courseid=101','courseid=102'),
  page.replace('clazzid=201','clazzid=202'),
  page.replace('cpi=301','cpi=302'),
  page.replace('cpi=301','cpi=301&cPi=301'),
  page.replace('courseid=101','courseid=101&courseId=101'),
  'https://mooc1-2.chaoxing.com/ananas/modules/video/index.html?courseid=102'
 ])('reports a different or ambiguous course page: %s',url=>expect(coursePageIdentity('chaoxing',selected,url)).toBe('different'))
 it.each([
  selected+'&ckenc=current',
  'https://i.chaoxing.com/base?t=1',
  'https://mooc1-2.chaoxing.com/ananas/modules/video/index.html?v=1',
  'https://mooc1-2.chaoxing.com/mooc-ans/mycourse/stu?clazzid=201&cpi=301',
  page.replace('&clazzid=201',''),
  page.replace('https:','http:'),
  'https://example.org/mycourse/stu?courseid=101&clazzid=201&cpi=301'
 ])('does not prove the selected course from an entry, unrelated or unidentified page: %s',url=>expect(coursePageIdentity('chaoxing',selected,url)).toBe('unknown'))
 it('requires a persistable stored identity before comparing pages',()=>{
  expect(coursePageIdentity('chaoxing','https://mooc1-2.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=101&enc=synthetic-context',page)).toBe('unknown')
  expect(coursePageIdentity('chaoxing','https://mooc1-2.chaoxing.com/course/101.html','https://mooc1-2.chaoxing.com/course/101.html')).toBe('same')
  expect(coursePageIdentity('chaoxing','https://mooc1-2.chaoxing.com/course/101.html','https://mooc1-2.chaoxing.com/course/102.html')).toBe('unknown')
 })
 it('compares other platforms by their exact stored identity',()=>{
  expect(coursePageIdentity('icourse','https://www.icourse163.org/learn/COURSE-101','https://www.icourse163.org/learn/COURSE-101')).toBe('same')
  expect(coursePageIdentity('icourse','https://www.icourse163.org/learn/COURSE-101','https://www.icourse163.org/learn/COURSE-102')).toBe('unknown')
  expect(coursePageIdentity('icourse','https://www.icourse163.org/learn/COURSE-101?token=synthetic','https://www.icourse163.org/learn/COURSE-101?token=synthetic')).toBe('unknown')
 })
})
