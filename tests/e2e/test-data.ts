import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, sep } from 'node:path'

type TestDataKind = 'e2e' | 'soak'
const markerName = '.keyu-test-data-profile.json'
const ownedProfiles = new Map<string, { kind: TestDataKind; token: string }>()

async function testDataRoot(projectDirectory: string): Promise<string> {
 const projectRoot = await realpath(projectDirectory)
 const root = join(projectRoot, '.test-data')
 await mkdir(root, { recursive: true })
 const metadata = await lstat(root)
 if (!metadata.isDirectory() || metadata.isSymbolicLink()) throw new Error('拒绝操作非普通测试数据目录。')
 const resolvedRoot = await realpath(root)
 if (relative(projectRoot, resolvedRoot).toLowerCase() !== '.test-data') throw new Error('测试数据目录解析到项目之外。')
 return resolvedRoot
}

export async function createTestDataDirectory(kind: TestDataKind, projectDirectory = process.cwd()): Promise<string> {
 const root = await testDataRoot(projectDirectory)
 const directory = await mkdtemp(join(root, `${kind}-`))
 const token = randomUUID()
 try {
  await writeFile(join(directory, markerName), JSON.stringify({ application: 'keyu-desktop', kind, token }), { flag: 'wx' })
  ownedProfiles.set(await realpath(directory), { kind, token })
  return directory
 } catch (error) {
  await rm(directory, { recursive: true, force: true })
  throw error
 }
}

async function assertNoReparsePoints(directory: string): Promise<void> {
 for (const entry of await readdir(directory, { withFileTypes: true })) {
  const path = join(directory, entry.name)
  const metadata = await lstat(path)
  if (metadata.isSymbolicLink()) throw new Error(`拒绝清理包含重解析点的测试数据：${path}`)
  if (metadata.isDirectory()) await assertNoReparsePoints(path)
 }
}

export async function removeTestDataDirectory(directory: string, projectDirectory = process.cwd()): Promise<void> {
 const root = await testDataRoot(projectDirectory)
 const metadata = await lstat(directory)
 if (!metadata.isDirectory() || metadata.isSymbolicLink()) throw new Error('拒绝清理非普通测试数据目录。')
 const resolvedDirectory = await realpath(directory)
 const relativeDirectory = relative(root, resolvedDirectory)
 if (!relativeDirectory || relativeDirectory === '.' || isAbsolute(relativeDirectory) || relativeDirectory.includes(sep)) {
  throw new Error('拒绝清理测试数据根目录或其非直接子目录。')
 }
 if (!['e2e-', 'soak-'].some(prefix => basename(resolvedDirectory).startsWith(prefix))) {
  throw new Error('拒绝清理非本项目自动化测试生成的目录。')
 }
 const ownership = ownedProfiles.get(resolvedDirectory)
 const markerPath = join(resolvedDirectory, markerName)
 let markerMetadata
 try { markerMetadata = await lstat(markerPath) }
 catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('拒绝清理没有所有权标记的测试数据。')
  throw error
 }
 if (!markerMetadata.isFile() || markerMetadata.isSymbolicLink()) throw new Error('拒绝清理没有所有权标记的测试数据。')
 const marker = JSON.parse(await readFile(markerPath, 'utf8')) as { application?: string; kind?: TestDataKind; token?: string }
 if (!ownership || marker.application !== 'keyu-desktop' || marker.kind !== ownership.kind || marker.token !== ownership.token) {
  throw new Error('拒绝清理不属于本轮自动化测试的目录。')
 }
 await assertNoReparsePoints(resolvedDirectory)
 await rm(resolvedDirectory, { recursive: true })
 ownedProfiles.delete(resolvedDirectory)
}
