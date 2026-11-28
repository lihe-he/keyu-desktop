const { _electron: electron }=require('@playwright/test');
const fs=require('node:fs/promises'); const path=require('node:path'); const assert=require('node:assert/strict');
const { verificationProfile }=require('./verification-profile.cjs');
const executablePath=path.resolve(process.argv[2]||'release/win-unpacked/CampusCourseDesktop.exe');
const report={passed:false,at:new Date().toISOString(),executablePath,isolatedVerification:true};
const profile=verificationProfile();
let app,page,created=null,before,environment,emptyProduction,profilePrepared=false,profileCleaned=false;
(async()=>{
 const env=Object.fromEntries(Object.entries(process.env).filter(([,v])=>v!==undefined));delete env.ELECTRON_RUN_AS_NODE;
 env.CAMPUS_TEST_MODE='1';env.CAMPUS_USER_DATA=path.resolve('.test-data/should-not-be-used-by-package');
 try{
  await profile.prepare();profilePrepared=true;
  app=await electron.launch({executablePath,args:profile.args,env,timeout:30000});
  page=await app.firstWindow();await page.waitForFunction(()=>!!window.campus);
  await profile.verify(app);
  const command=async c=>{const r=await page.evaluate(c=>window.campus.command(c),c);assert.equal(r.ok,true,r.error);return r.data};
  const snap=async()=>{const r=await page.evaluate(()=>window.campus.snapshot());assert.equal(r.ok,true);return r.data};
  before=await snap();assert.equal(before.fixtureMode,false);assert.equal(before.platforms.every(p=>p.verification==='unverified'),true);
  environment=await app.evaluate(({app})=>({packaged:app.isPackaged,userData:app.getPath('userData'),testHook:typeof globalThis.__campusTest,version:app.getVersion()}));
  assert.equal(environment.packaged,true);assert.equal(environment.testHook,'undefined');assert(!environment.userData.includes('should-not-be-used'));
  emptyProduction=before.accounts.length===0&&before.courses.length===0&&before.tasks.length===0;
  await page.waitForSelector('h1');await page.screenshot({path:path.join(profile.directory,'packaged-home.png')});
  created=await command({type:'account.add',platform:'chaoxing',label:'安装校验临时账号'});
  await command({type:'settings.update',settings:{muteAll:!before.settings.muteAll}});
  const after=await snap();assert(after.accounts.some(a=>a.id===created.id));
  await command({type:'account.delete',accountId:created.id});created=null;
  await command({type:'settings.update',settings:{muteAll:before.settings.muteAll}});
  const final=await snap();assert.equal(final.accounts.length,before.accounts.length);
  // Closing a production window must hide to tray, not destroy the process.
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
  const hidden=await app.evaluate(({BrowserWindow})=>!BrowserWindow.getAllWindows()[0].isVisible());assert.equal(hidden,true);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show());
 }finally{
  if(app){await app.close();profile.markProcessExited();await profile.cleanup();profileCleaned=true}
 }
 report.passed=true;report.finishedAt=new Date().toISOString();report.temporaryProfileCleaned=profileCleaned;
 report.environment={...environment,userData:"%TEMP%/CampusCourseDesktop-verification/[test-profile]"};
 report.emptyProduction=emptyProduction;report.accountRoundtrip=true;report.trayClose=true;report.fixtureOverrideRejected=true;
 await fs.mkdir('reports',{recursive:true});await fs.writeFile('reports/packaged-smoke.json',JSON.stringify(report,null,2));
 console.log('Packaged smoke checks passed.');
})().catch(async e=>{
 report.passed=false;report.finishedAt=new Date().toISOString();report.error=String(e);
 report.temporaryProfile=profileCleaned?'cleaned':profilePrepared?'retained':'not-created';
 await fs.mkdir('reports',{recursive:true});await fs.writeFile('reports/packaged-smoke.json',JSON.stringify(report,null,2));
 console.error(e);process.exitCode=1;
});
