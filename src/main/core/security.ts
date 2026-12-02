import { createHash } from 'node:crypto'
import type { PlatformId } from '../../shared/contracts'
import { platformOf } from '../../shared/platforms'
export function isAllowedUrl(platform: PlatformId, raw: string): boolean {
 try { const url = new URL(raw); return url.protocol === 'https:' && !url.username && !url.password && (!url.port || url.port === '443') && platformOf(platform).roots.some(root => url.hostname === root || url.hostname.endsWith('.' + root)) } catch { return false }
}
// Only the platform's authentication hosts need a separate login window.
export function isAuthenticationUrl(platform:PlatformId,raw:string):boolean {
 if(!isAllowedUrl(platform,raw))return false
 const hosts:Record<PlatformId,string[]>={chaoxing:['passport2.chaoxing.com','passport.chaoxing.com'],icourse:['reg.163.com','urs.163.com','passport.163.com'],zhihuishu:['login.zhihuishu.com','passport.zhihuishu.com']}
 const hostname=new URL(raw).hostname
 return hosts[platform].some(host=>hostname===host||hostname.endsWith('.'+host))
}
export function safeUrl(raw: string): string {
 try { const url = new URL(raw); return url.protocol === 'https:' ? url.origin + '/[path-redacted]' : '[local-or-invalid-url]' } catch { return '[invalid-url]' }
}
export function fingerprint(value: string): string { return createHash('sha256').update(value).digest('hex').slice(0, 20) }
export function redact(text: string): string {
 return text.replace(/https?:\/\/[^\s"'<>]+/gi, '[url-redacted]').replace(/(^|[^A-Za-z0-9_])(?:cookie|authorization|password|passwd|token|ticket|secret|signature|ckenc|oldenc|stuenc|enc|验证码|密码)(?=\s*[:=])\s*[:=]\s*[^\s,;]+/gi, '$1[credential-redacted]').slice(0, 1200)
}
export function trustedSender(senderId: number, expectedId: number, isMainFrame: boolean, url: string, expectedUrl: string): boolean {
 if (senderId !== expectedId || !isMainFrame) return false
 try { const actual = new URL(url); const expected = new URL(expectedUrl); actual.hash=''; expected.hash=''; return actual.href === expected.href } catch { return false }
}
export const partitionFor = (platform: PlatformId, accountId: string): string => 'persist:campus-' + platform + '-' + fingerprint(accountId)

function sensitiveCourseKey(platform:PlatformId,key:string):boolean {
 const sensitive=(value:string):boolean=>/token|ticket|password|passwd|cookie|authorization|secret|signature|ckenc|access.?key|auth.?key|session.?id/i.test(value)||(platform==='chaoxing'&&/^(?:enc|oldenc|stuenc)(?:=|$)/i.test(value))
 let value=key
 for(let depth=0;depth<4;depth++){
  if(sensitive(value))return true
  try{const decoded=decodeURIComponent(value.replace(/\+/g,' '));if(decoded===value)return false;value=decoded}catch{return false}
 }
 return sensitive(value)
}

function decodeParameterKey(key:string):string|null {
 let value=key.replace(/\+/g,' ')
 for(let depth=0;depth<5;depth++){
  try{const decoded=decodeURIComponent(value);if(decoded===value)return value;value=decoded}catch{return null}
 }
 return null
}

function hasMalformedQueryKey(search:string):boolean {
 const value=search.startsWith('?')?search.slice(1):search
 return value!==''&&value.split('&').some(parameter=>{
  const separator=parameter.indexOf('='),key=separator<0?parameter:parameter.slice(0,separator)
  return decodeParameterKey(key)===null
 })
}

function hasEncodedParameterDelimiter(value:string):boolean {
 let current=value
 for(let depth=0;depth<4;depth++){
  if(/[=&?]/.test(current)||/%(?:25)*(?:26|3d|3f)/i.test(current))return true
  try{const decoded=decodeURIComponent(current);if(decoded===current)return false;current=decoded}catch{return false}
 }
 return /[=&?]/.test(current)||/%(?:25)*(?:26|3d|3f)/i.test(current)
}

function hashParameterKeys(hash:string):(string|null)[] {
 let value=hash.startsWith('#')?hash.slice(1):hash
 const keys:(string|null)[]=[]
 for(let depth=0;depth<4;depth++){
  const queryIndex=value.indexOf('?'),parameters=queryIndex<0?value:value.slice(queryIndex+1)
  if(queryIndex>=0||/[=&]/.test(parameters))for(const parameter of parameters.split('&')){
   const separator=parameter.search(/=|%3d/i),key=separator<0?parameter:parameter.slice(0,separator)
   keys.push(decodeParameterKey(key))
  }
  try{const decoded=decodeURIComponent(value);if(decoded===value)break;value=decoded}catch{break}
 }
 if(/%(?:25)*(?:26|3d|3f)/i.test(value))keys.push(null)
 return keys.length?keys:hasEncodedParameterDelimiter(hash)?[null]:[]
}

// Signed login routes are intentionally not persisted as course addresses.
export function isPersistableCourseUrl(platform:PlatformId,raw:string):boolean {
 if(!isAllowedUrl(platform,raw))return false
 const url=new URL(raw),hashKeys=hashParameterKeys(url.hash)
 return !hasMalformedQueryKey(url.search)&&![...url.searchParams.keys()].some(key=>sensitiveCourseKey(platform,key))&&!hashKeys.some(key=>key===null||sensitiveCourseKey(platform,key))&&!/[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/.test(raw)
}

export function chapterIdentityUrl(platform:PlatformId,raw:string):string|null {
 if(!isAllowedUrl(platform,raw))return null
 const url=new URL(raw),hashKeys=hashParameterKeys(url.hash)
 if(hasMalformedQueryKey(url.search))return null
 for(const key of [...url.searchParams.keys()])if(sensitiveCourseKey(platform,key))url.searchParams.delete(key)
 if(hashKeys.some(key=>key===null||sensitiveCourseKey(platform,key)))url.hash=''
 if(/[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/.test(url.href))return null
 return url.href
}

// A v24 URL without its signature is an identity only. Never navigate to this
// stored identity: resolve the original visible link in the account's directory.
export function isDirectoryCourse(platform:PlatformId,raw:string):boolean {
 try {const u=new URL(raw);return platform==='chaoxing'&&isAllowedUrl(platform,raw)&&u.hostname==='v24.chaoxing.com'&&u.pathname==='/courselist/opencoursenewfy'}catch{return false}
}
export function courseIdentityUrl(platform:PlatformId,raw:string):string|null {
 if(!isDirectoryCourse(platform,raw))return isPersistableCourseUrl(platform,raw)?raw:null
 const u=new URL(raw),keys=['role','courseId','clazzId','cpi']
 if(u.hash||[...u.searchParams.keys()].some(k=>!keys.includes(k)&&k!=='ckenc'))return null
 if([...u.searchParams.keys()].some(k=>u.searchParams.getAll(k).length!==1))return null
 if(u.searchParams.get('role')!=='3'||keys.slice(1).some(k=>!/^\d{1,24}$/.test(u.searchParams.get(k)??'')))return null
 const identity=new URL(u.origin+u.pathname)
 for(const k of keys)identity.searchParams.set(k,u.searchParams.get(k)!)
 return identity.href
}

export function chapterMatchesCourse(platform:PlatformId,courseRaw:string,candidateRaw:string):boolean {
 if(platform!=='chaoxing')return true
 try {
  const course=new URL(courseRaw),candidate=new URL(candidateRaw)
  const v24=isDirectoryCourse(platform,courseRaw)
  const keys=v24?['courseid','clazzid']:['courseid','clazzid','cpi']
  for(const key of keys){
   const expected=queryValues(course,key),actual=queryValues(candidate,key)
   if(expected.length>1||actual.length>1||(expected.length===1&&(actual.length!==1||expected[0]!==actual[0])))return false
  }
  if(v24){
   const expected=queryValues(course,'cpi'),actual=queryValues(candidate,'cpi')
   if(actual.length>1||(actual.length===1&&(expected.length!==1||actual[0]!==expected[0])))return false
  }
  return true
 }catch{return false}
}

function queryValues(url:URL,key:string):string[] {
 return [...url.searchParams.entries()].filter(([name])=>name.toLowerCase()===key).map(([,value])=>value)
}

export type CoursePageIdentity='same'|'different'|'unknown'
// A displayed page belongs to a stored course only through its identifiers.
// Missing identifiers never prove a match; conflicting or repeated ones reject it.
export function coursePageIdentity(platform:PlatformId,courseRaw:string,pageRaw:string):CoursePageIdentity {
 const expected=courseIdentityUrl(platform,courseRaw)
 if(!expected||!isAllowedUrl(platform,pageRaw))return 'unknown'
 if(platform!=='chaoxing')return courseIdentityUrl(platform,pageRaw)===expected?'same':'unknown'
 if(isDirectoryCourse(platform,pageRaw))return 'unknown'
 const course=new URL(courseRaw),page=new URL(pageRaw)
 const v24=isDirectoryCourse(platform,courseRaw)
 const keys=v24?['courseid','clazzid']:['courseid','clazzid','cpi']
 for(const key of keys){
  const wanted=queryValues(course,key),actual=queryValues(page,key)
  if(wanted.length>1||actual.length>1)return 'different'
  if(wanted.length===1&&actual.length===0)return 'unknown'
  if(wanted.length===1&&wanted[0]!==actual[0])return 'different'
 }
 if(v24){
  const wanted=queryValues(course,'cpi'),actual=queryValues(page,'cpi')
  if(actual.length>1||(actual.length===1&&wanted.length===1&&actual[0]!==wanted[0]))return 'different'
 }
 if(queryValues(course,'courseid').length)return queryValues(page,'courseid').length?'same':'unknown'
 return courseIdentityUrl(platform,pageRaw)===expected?'same':'unknown'
}
