import type { Course, PlatformId } from '../../shared/contracts'
import type { PageCheckChapterAddress, PageCheckFinding, PageCheckFrames, PageCheckLayout, PageCheckResult } from '../../shared/page-check'
import { chapterIdentityUrl, chapterMatchesCourse, courseIdentityUrl, isAllowedUrl, isPersistableCourseUrl } from '../core/security'
import type { PageProbe } from './types'

export function videoCount(probe: PageProbe): number {
 return probe.visibleVideos ?? (probe.media ? 1 : 0)
}

function chaoxingLayout(rawUrl: string): PageCheckLayout | undefined {
 if (!isAllowedUrl('chaoxing', rawUrl)) return
 const { hostname, pathname } = new URL(rawUrl)
 if (hostname === 'i.chaoxing.com' && pathname === '/') return 'chaoxing-space'
 if (hostname === 'v24.chaoxing.com' && pathname === '/wfw/courselist/course3') return 'chaoxing-v24-directory'
 if (/\/(?:visit\/stucoursemiddle|mycourse\/studentcourse)$/.test(pathname)) return 'chaoxing-course'
 if (pathname.endsWith('/knowledge/cards')) return 'chaoxing-lesson-frame'
}

export function summarizePage(platform: PlatformId, frames: PageCheckFrames, probes: PageProbe[], course?:Course): PageCheckResult {
 // Project known facts into new values; never serialize an input probe or its strings.
 const layouts = new Set<PageCheckLayout>(), courses = new Set<string>()
 let chapterCandidates = 0, usableChapters = 0, visibleVideos = 0
 const chapterAddress: PageCheckChapterAddress = { rejectedChapterUrls: 0, rejectedFrameUrls: 0, rejectedCourseUrls: 0, noTarget: 0 }
 const chapterStructure = { navigation: false, navigationHasDataUrl: false, iframes: 0, iframesWithSrc: 0 }
 for (const probe of probes) {
  if (platform === 'chaoxing') {
   const layout = chaoxingLayout(probe.url)
   if (layout) layouts.add(layout)
  }
  for (const course of probe.courses) {
   const identity = courseIdentityUrl(platform, course.url)
   if (identity) courses.add(identity)
  }
  chapterCandidates += probe.chapters.length
  if (probe.chapterStructure) {
   chapterStructure.navigation ||= probe.chapterStructure.navigation
   chapterStructure.navigationHasDataUrl ||= probe.chapterStructure.navigationHasDataUrl
   chapterStructure.iframes = Math.min(1000, chapterStructure.iframes + probe.chapterStructure.iframes)
   chapterStructure.iframesWithSrc = Math.min(1000, chapterStructure.iframesWithSrc + probe.chapterStructure.iframesWithSrc)
  }
  const probeUrl = chapterIdentityUrl(platform, probe.url)
  for (const chapter of probe.chapters) {
   const chapterUrl = chapterIdentityUrl(platform, chapter.url)
   let usable=false
   if (chapter.target) {
    const frameUrl = chapterIdentityUrl(platform, chapter.target.frameUrl)
    if (chapterUrl === null) chapterAddress.rejectedChapterUrls++
    else if (frameUrl === null || probeUrl === null || frameUrl !== probeUrl) chapterAddress.rejectedFrameUrls++
    usable=chapterUrl!==null&&frameUrl!==null&&frameUrl===probeUrl
   } else {
    chapterAddress.noTarget++
    usable=isPersistableCourseUrl(platform, chapter.url)
    if(!usable)chapterAddress.rejectedChapterUrls++
   }
   if(usable&&course){
    if(!chapterMatchesCourse(platform,course.url,chapter.url)||!chapterMatchesCourse(platform,course.url,chapter.target?.frameUrl??probe.url))chapterAddress.rejectedCourseUrls++
    else usableChapters++
   }else if(usable)usableChapters++
  }
  visibleVideos += videoCount(probe)
 }
 if (courses.size) layouts.add('directory')
 if (chapterCandidates) layouts.add('chapters')
 if (visibleVideos) layouts.add('player')

 let finding: PageCheckFinding | null = null
 if (probes.some(probe => probe.login === 'attention')) finding = 'verification'
 else if (probes.some(probe => probe.login === 'logged-out')) finding = 'login'
 else if (visibleVideos > 1) finding = 'multiple-videos'
 else if (probes.some(probe => probe.media?.error)) finding = 'player-error'
 else if (probes.some(probe => probe.issue)) finding = 'page-prompt'
 else if (chapterCandidates && !usableChapters) finding = 'chapter-address'
 else if (layouts.has('chaoxing-course') && !chapterCandidates && !visibleVideos) finding = 'no-chapters'
 else if (!courses.size && !chapterCandidates && !visibleVideos) finding = 'no-known-structure'

 return { status: 'read', frames, layouts: [...layouts], courses: courses.size, chapterCandidates, usableChapters, courseChecked:Boolean(course), chapterAddress, chapterStructure, visibleVideos, finding }
}
