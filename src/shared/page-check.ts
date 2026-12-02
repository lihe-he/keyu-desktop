import type { PlatformId, RuntimeInfo } from './contracts'

export type PageCheckStatus = 'read' | 'loading' | 'changed' | 'unsupported' | 'frame-limit' | 'unreadable' | 'incomplete'
export type PageCheckLayout = 'chaoxing-space' | 'chaoxing-v24-directory' | 'chaoxing-course' | 'chaoxing-lesson-frame' | 'directory' | 'chapters' | 'player'
export type PageCheckFinding = 'login' | 'verification' | 'multiple-videos' | 'player-error' | 'page-prompt' | 'chapter-address' | 'no-chapters' | 'no-known-structure'

export interface PageCheckFrames { eligible: number; ignored: number }
export interface PageCheckChapterAddress {
 rejectedChapterUrls: number
 rejectedFrameUrls: number
 rejectedCourseUrls: number
 noTarget: number
}
export interface PageCheckChapterStructure {
 navigation: boolean
 navigationHasDataUrl: boolean
 iframes: number
 iframesWithSrc: number
}

export type PageCheckResult =
 | { status: Exclude<PageCheckStatus, 'read'>; frames: PageCheckFrames | null }
 | {
   status: 'read'
   frames: PageCheckFrames
   layouts: PageCheckLayout[]
   courses: number
   chapterCandidates: number
   usableChapters: number
   courseChecked: boolean
   chapterAddress: PageCheckChapterAddress
   chapterStructure: PageCheckChapterStructure
   visibleVideos: number
   finding: PageCheckFinding | null
  }

export interface PageCheckReport {
 platform: PlatformId
 mode: RuntimeInfo['mode']
 courseBound: boolean
 matchingCourses: number
 version: string
 fixture: boolean
 result: PageCheckResult
}
