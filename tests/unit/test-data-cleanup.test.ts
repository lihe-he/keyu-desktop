import { afterEach, describe, expect, it } from 'vitest'
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTestDataDirectory, removeTestDataDirectory } from '../e2e/test-data'

const temporaryProjects: string[] = []

async function temporaryProject(): Promise<string> {
 const project = await mkdtemp(join(tmpdir(), 'keyu-e2e-data-test-'))
 temporaryProjects.push(project)
 return project
}

afterEach(async () => {
 await Promise.all(temporaryProjects.splice(0).map(project => rm(project, { recursive: true, force: true })))
})

describe('automation test data cleanup', () => {
 it('removes only the owned profile directory and preserves siblings', async () => {
  const project = await temporaryProject()
  const profile = await createTestDataDirectory('e2e', project)
  const sibling = join(project, '.test-data', 'e2e-preserve')
  await mkdir(sibling, { recursive: true })
  await writeFile(join(profile, 'campus.sqlite3'), 'test profile')
  await writeFile(join(sibling, 'sentinel.txt'), 'preserve')

  await removeTestDataDirectory(profile, project)

  await expect(lstat(profile)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(join(sibling, 'sentinel.txt'), 'utf8')).resolves.toBe('preserve')
 })

 it.each(['outside project', 'test-data root', 'nested path'])( 'refuses to remove %s', async kind => {
  const project = await temporaryProject()
  const outside = join(project, 'outside')
  const root = join(project, '.test-data')
  const candidate = kind === 'outside project'
   ? outside
   : kind === 'test-data root'
    ? root
    : join(root, 'e2e-parent', 'nested')
  await mkdir(candidate, { recursive: true })
  await writeFile(join(candidate, 'sentinel.txt'), 'preserve')

  await expect(removeTestDataDirectory(candidate, project)).rejects.toThrow()

  await expect(readFile(join(candidate, 'sentinel.txt'), 'utf8')).resolves.toBe('preserve')
 })

 it('refuses to remove a matching prefix directory without this run ownership marker', async () => {
  const project = await temporaryProject()
  const candidate = join(project, '.test-data', 'e2e-preserve')
  await mkdir(candidate, { recursive: true })
  await writeFile(join(candidate, 'sentinel.txt'), 'preserve')

  await expect(removeTestDataDirectory(candidate, project)).rejects.toThrow('所有权标记')

  await expect(readFile(join(candidate, 'sentinel.txt'), 'utf8')).resolves.toBe('preserve')
 })

 it('refuses to remove a generated profile containing a reparse point', async () => {
  const project = await temporaryProject()
  const profile = await createTestDataDirectory('soak', project)
  const outside = join(project, 'outside')
  await mkdir(outside)
  await writeFile(join(outside, 'sentinel.txt'), 'preserve')
  await symlink(outside, join(profile, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')

  await expect(removeTestDataDirectory(profile, project)).rejects.toThrow('重解析点')

  await expect(readFile(join(outside, 'sentinel.txt'), 'utf8')).resolves.toBe('preserve')
 })
})
