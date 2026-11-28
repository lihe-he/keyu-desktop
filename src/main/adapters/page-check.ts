import type { PlatformId } from '../../shared/contracts'
import type { PageCheckFinding, PageCheckFrames, PageCheckLayout, PageCheckResult } from '../../shared/page-check'
import { chapterIdentityUrl, courseIdentityUrl, isAllowedUrl, isPersistableCourseUrl } from '../core/security'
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

export function summarizePage(platform: PlatformId, frames: PageCheckFrames, probes: PageProbe[]): PageCheckResult {
 // Project known facts into new values; never serialize an input probe or its strings.
 const layouts = new Set<PageCheckLayout>(), courses = new Set<string>()
 let chapterCandidates = 0, usableChapters = 0, visibleVideos = 0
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
  usableChapters += probe.chapters.filter(chapter => chapter.target
   ? chapterIdentityUrl(platform, chapter.url) !== null && chapterIdentityUrl(platform, chapter.target.frameUrl) !== null
   : isPersistableCourseUrl(platform, chapter.url)).length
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

 return { status: 'read', frames, layouts: [...layouts], courses: courses.size, chapterCandidates, usableChapters, visibleVideos, finding }
}
