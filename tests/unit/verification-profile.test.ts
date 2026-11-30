import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verificationProfilePath } from '../../src/main/core/verification-profile'

const require = createRequire(import.meta.url)
const fsPromises = require('node:fs/promises')
const { verificationProfile } = require('../../scripts/verification-profile.cjs') as { verificationProfile: (options?: { id?: string; tempDirectory?: string }) => any }
const temporaryRoots: string[] = []

async function temporaryRoot() {
 const root = await mkdtemp(join(tmpdir(), 'keyu-verification-profile-test-'))
 temporaryRoots.push(root)
 return root
}

afterEach(async () => {
 vi.restoreAllMocks()
 await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('local packaged verification profile',()=>{
 it('is confined to a dedicated temporary directory',()=>{
  const id='12345678-1234-4123-8123-123456789abc'
  expect(verificationProfilePath(id,'/temp')).toBe(join('/temp','CampusCourseDesktop-verification',id))
 })
 it.each(['','../CampusCourseDesktop','C:\\Users\\test','12345678-1234-4123-8123-123456789abc/../other','not-a-uuid'])('rejects invalid IDs instead of falling back to real accounts: %s',id=>{
  expect(()=>verificationProfilePath(id,'/temp')).toThrow('未访问日常账号数据')
 })
})

describe('one-time packaged verification profiles',()=>{
 const id='12345678-1234-4123-8123-123456789abc'

 it('removes only its marked profile after the app exits',async()=>{
  const tempDirectory=await temporaryRoot()
  const profile=verificationProfile({id,tempDirectory})
  const sibling=join(tempDirectory,'CampusCourseDesktop-verification','manual-acceptance-profile')
  await mkdir(sibling,{recursive:true})
  await writeFile(join(sibling,'campus.sqlite3'),'preserve')
  await profile.prepare()
  profile.markProcessExited()
  await expect(profile.cleanup()).resolves.toBe(true)
  await expect(lstat(profile.directory)).rejects.toMatchObject({code:'ENOENT'})
  await expect(readFile(join(sibling,'campus.sqlite3'),'utf8')).resolves.toBe('preserve')
 })

 it('removes the dedicated root only when no other verification profile remains',async()=>{
  const tempDirectory=await temporaryRoot()
  const profile=verificationProfile({id,tempDirectory})
  const root=join(tempDirectory,'CampusCourseDesktop-verification')
  await profile.prepare()
  profile.markProcessExited()
  await profile.cleanup()
  await expect(lstat(root)).rejects.toMatchObject({code:'ENOENT'})
 })

 it('refuses cleanup until process exit is confirmed',async()=>{
  const profile=verificationProfile({id,tempDirectory:await temporaryRoot()})
  await profile.prepare()
  await expect(profile.cleanup()).rejects.toThrow('before the app exits')
  await expect(readFile(join(profile.directory,'.keyu-verification-profile.json'),'utf8')).resolves.toContain(id)
  profile.markProcessExited()
  await profile.cleanup()
 })

 it('removes only the newly-created directory when its ownership marker cannot be written', async () => {
  const tempDirectory = await temporaryRoot()
  const profile = verificationProfile({ id, tempDirectory })
  const root = join(tempDirectory, 'CampusCourseDesktop-verification')
  vi.spyOn(fsPromises, 'writeFile').mockRejectedValueOnce(new Error('disk full'))

  await expect(profile.prepare()).rejects.toThrow('disk full')

  await expect(lstat(profile.directory)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(lstat(root)).rejects.toMatchObject({ code: 'ENOENT' })
 })

 it('retains a profile if its ownership marker has changed',async()=>{
  const profile=verificationProfile({id,tempDirectory:await temporaryRoot()})
  await profile.prepare()
  await writeFile(join(profile.directory,'.keyu-verification-profile.json'),JSON.stringify({application:'other',id}))
  profile.markProcessExited()
  await expect(profile.cleanup()).rejects.toThrow('ownership marker')
  await expect(lstat(profile.directory)).resolves.toBeDefined()
 })

 it('refuses to remove a reparse-point profile directory',async()=>{
  const tempDirectory=await temporaryRoot()
  const profile=verificationProfile({id,tempDirectory})
  await profile.prepare()
  const outside=join(tempDirectory,'outside')
  await mkdir(outside)
  await rm(profile.directory,{recursive:true})
  await symlink(outside,profile.directory,process.platform==='win32'?'junction':'dir')
  profile.markProcessExited()
  await expect(profile.cleanup()).rejects.toThrow('reparse point')
  await expect(lstat(outside)).resolves.toBeDefined()
 })
})
