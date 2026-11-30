const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
// One-off smoke checks never share or remove real student sessions.
const profileRootName = 'CampusCourseDesktop-verification';
const markerName = '.keyu-verification-profile.json';
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function assertRegularDirectory(directory) {
 const stat = await fs.lstat(directory);
 assert(stat.isDirectory() && !stat.isSymbolicLink(), 'Refusing to use a reparse-point verification directory.');
}

async function assertNoReparsePoints(directory) {
 const stat = await fs.lstat(directory);
 assert(!stat.isSymbolicLink(), 'Refusing to remove a verification profile containing a reparse point.');
 if (!stat.isDirectory()) return;
 for (const name of await fs.readdir(directory)) {
  await assertNoReparsePoints(path.join(directory, name));
 }
}

async function removeEmptyRoot(root, tempDirectory) {
 try {
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) return;
  const [realTempDirectory, realRoot] = await Promise.all([fs.realpath(tempDirectory), fs.realpath(root)]);
  if (path.dirname(realRoot) !== realTempDirectory || path.basename(realRoot) !== profileRootName) return;
  if ((await fs.readdir(root)).length > 0) return;
  await fs.rmdir(root);
 } catch (error) {
  if (!['ENOENT', 'ENOTEMPTY'].includes(error?.code)) throw error;
 }
}

function verificationProfile(options = {}) {
 const id = options.id || randomUUID();
 assert(idPattern.test(id), 'Refusing to use an invalid verification profile ID.');
 const tempDirectory = path.resolve(options.tempDirectory || os.tmpdir());
 const root = path.join(tempDirectory, profileRootName);
 const directory = path.join(root, id);
 const markerPath = path.join(directory, markerName);
 const ownerToken = randomUUID();
 let prepared = false;
 let processExited = false;
 return {
  id,
  directory,
  args: ['--campus-verification-profile=' + id],
  async prepare() {
   await fs.mkdir(root, { recursive: true });
   await assertRegularDirectory(root);
   await fs.mkdir(directory);
   try {
    await fs.writeFile(markerPath, JSON.stringify({ application: 'keyu-desktop', id, ownerToken }), { flag: 'wx' });
    prepared = true;
   } catch (error) {
    try {
     await assertRegularDirectory(root);
     await assertRegularDirectory(directory);
     const [realRoot, realDirectory] = await Promise.all([fs.realpath(root), fs.realpath(directory)]);
     assert.equal(path.dirname(realDirectory), realRoot, 'Refusing to remove a partially-created profile outside the verification root.');
     assert.equal(path.basename(realDirectory), id, 'Refusing to remove a partially-created profile with an unexpected ID.');
     await assertNoReparsePoints(directory);
     await fs.rm(directory, { recursive: true, force: false, maxRetries: 3, retryDelay: 100 });
     await removeEmptyRoot(root, tempDirectory);
    } catch (cleanupError) {
     error.cleanupError = cleanupError;
    }
    throw error;
   }
  },
  async verify(app) {
   const paths = await app.evaluate(({ app }) => ({ actual: app.getPath('userData'), temp: app.getPath('temp') }));
   assert.equal(path.resolve(paths.actual), path.resolve(paths.temp, profileRootName, id), 'Refusing verification against normal user data.');
  },
  markProcessExited() {
   assert(prepared, 'Refusing to release a profile that was not prepared by this check.');
   processExited = true;
  },
  async cleanup() {
   if (!prepared) return false;
   assert(processExited, 'Refusing to remove a verification profile before the app exits.');
   assert.equal(path.dirname(directory), root, 'Refusing to remove a profile outside the dedicated verification root.');
   assert.equal(path.basename(directory), id, 'Refusing to remove a profile with an unexpected ID.');
   await assertRegularDirectory(root);
   await assertNoReparsePoints(directory);
   const [realRoot, realDirectory] = await Promise.all([fs.realpath(root), fs.realpath(directory)]);
   assert.equal(path.dirname(realDirectory), realRoot, 'Refusing to remove a profile outside the dedicated verification root.');
   assert.equal(path.basename(realDirectory), id, 'Refusing to remove a profile with an unexpected ID.');
   const marker = await fs.readFile(markerPath, 'utf8');
   assert.deepEqual(JSON.parse(marker), { application: 'keyu-desktop', id, ownerToken }, 'Refusing to remove a profile without this check\'s ownership marker.');
   await fs.rm(directory, { recursive: true, force: false, maxRetries: 3, retryDelay: 100 });
   prepared = false;
   await removeEmptyRoot(root, tempDirectory);
   return true;
  }
 };
}
module.exports = { verificationProfile };
