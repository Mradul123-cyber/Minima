import assert from 'node:assert/strict';
import {_electron} from 'playwright';
import {createServer} from 'node:http';
let requests=0;
const server=createServer((_req,res)=>{requests++;res.end('local isolation probe');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
const profile=await mkdtemp(join(tmpdir(),'minima-lecture-probe-'));
let app;
try{
  app=await _electron.launch({args:['.','--user-data-dir='+profile],env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''}});
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
  const p=await app.firstWindow();
  await p.getByRole('textbox',{name:'Question',exact:true}).waitFor();
  const telemetry=await p.evaluate(async()=>{
    const id=crypto.randomUUID();
    const probe={title:'Isolation probe',summary:'Not a model reply; no lesson content.',html:'<main id="probe" onclick="void 0"><svg viewBox="0 0 50 50"><circle cx="25" cy="25" r="8"/></svg></main>',
      css:'circle{fill:var(--mint)}',js:'window.renderLecture=f=>document.getElementById("probe").dataset.cue=String(f.cue)',cues:['Diagnostic only.']};
    await window.minimaAskDot.LectureOpen(id,'MINIMA_LECTURE_V1\n'+JSON.stringify(probe),'chalk');
    await window.minimaAskDot.LectureFrame(id,{cue:0,seconds:0,progress:1,static:true});
    return window.minimaAskDot.LectureStats(id);
  });
  assert.ok(telemetry.readyMs>=0&&telemetry.frames===1);
  const guest=await app.evaluate(async({BrowserWindow},port)=>{
    const w=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('data:text/html;charset=utf-8,'));
    const p=w.webContents.getLastWebPreferences();
    const v=await w.webContents.executeJavaScript('({backend:typeof window.minimaAskDot,node:typeof require,process:typeof process,fetch:typeof fetch,rtc:typeof RTCPeerConnection,files:typeof showOpenFilePicker,origin:location.origin,attrs:document.getElementById("probe").hasAttribute("onclick"),cue:document.getElementById("probe").dataset.cue})');
    let offlineBlocked=false;
    try{
      await w.webContents.session.fetch('http://127.0.0.1:'+port+'/',{signal:AbortSignal.timeout(1500)});
    }catch{offlineBlocked=true;}
    return {offlineBlocked,prefs:{sandbox:p.sandbox,node:p.nodeIntegration,contextIsolation:p.contextIsolation,webSecurity:p.webSecurity,preload:p.preload??null},v};
  },server.address().port);
  assert.equal(guest.offlineBlocked,true);assert.equal(requests,0);assert.deepEqual(guest.prefs,{sandbox:true,node:false,contextIsolation:true,webSecurity:true,preload:null});
  assert.deepEqual(guest.v,{backend:'undefined',node:'undefined',process:'undefined',fetch:'undefined',rtc:'undefined',files:'undefined',origin:'null',attrs:false,cue:'0'});
  console.log('Isolation and clock probe passed',JSON.stringify(telemetry));
}finally{
  server.close();server.closeAllConnections();if(app)await app.close();
  if(dirname(profile)===tmpdir()&&profile.startsWith(join(tmpdir(),'minima-lecture-probe-')))await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
