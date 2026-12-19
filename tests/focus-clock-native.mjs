import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {build} from 'esbuild';
import {_electron} from 'playwright';
const root=await mkdtemp(join(tmpdir(),'minima-clock-test-'));
let electron;
try{
  const entry=join(root,'clock.cjs');
  await build({bundle:true,platform:'node',external:['electron'],outfile:entry,
    stdin:{resolveDir:process.cwd(),contents:`const {app}=require('electron');
    const {createFocusClockWindow}=require('./src/desktop/focus-clock-window.ts');
    app.whenReady().then(()=>{globalThis.clock=createFocusClockWindow();
      const now=Date.now();clock.show({since:now,deadline:now+120000,interval:120000,sound:false});});`},
    plugins:[{name:'raw-clock-view',setup(b){
      b.onResolve({filter:/focus-clock-view\.html\?raw$/},()=>({path:resolve('src/desktop/focus-clock-view.html')}));
    }}],loader:{'.html':'text'}});
  electron=await _electron.launch({args:[entry,'--user-data-dir='+root]});
  const page=await electron.firstWindow();
  await page.getByRole('timer').waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('minima-clock')?.getAttribute('aria-label')?.startsWith('Next reminder in '));
  for(let i=0;i<65;i++){
    if(await electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isAlwaysOnTop()))break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  const features=await electron.evaluate(({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows()[0];return {visible:w.isVisible(),focused:w.isFocused(),muted:w.webContents.isAudioMuted(),onTop:w.isAlwaysOnTop()};
  });
  assert.deepEqual(features,{visible:true,focused:false,muted:true,onTop:true});
  assert.equal(await page.locator('body').evaluate(el=>getComputedStyle(el).getPropertyValue('-webkit-app-region')),'drag');
  const placement=await electron.evaluate(({BrowserWindow,screen})=>{
    const b=BrowserWindow.getAllWindows()[0].getBounds();
    const area=screen.getDisplayMatching(b).workArea;
    return {x:b.x,y:b.y,expectedX:area.x+Math.max(0,area.width-b.width-48),
      expectedY:area.y+Math.max(0,area.height-b.height-12)};
  });
  assert.ok(Math.abs(placement.x-placement.expectedX)<=1,'bottom-right horizontal inset (DPI rounding)');
  assert.ok(Math.abs(placement.y-placement.expectedY)<=1,'bottom-right vertical inset (DPI rounding)');
  // The visual face is the source's embedded artwork, not a network image.
  await page.waitForFunction(()=>document.querySelector('minima-clock')?.shadowRoot?.getElementById('case')?.naturalWidth>0);
  await electron.evaluate(()=>{const now=Date.now(),until=now+10000;
    globalThis.clock.show({since:until,deadline:until+120000,interval:120000,sound:false,alarmUntil:until});
  });
  await page.getByRole('timer',{name:'Distraction reminder ringing'}).waitFor();
  assert.equal(await page.getByText('Reminder',{exact:true}).isVisible(),true);
  assert.equal(await page.locator('minima-clock').evaluate(el=>getComputedStyle(el).animationName),'clock-ring');
  assert.equal(await electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.isAudioMuted()),false);
  await page.getByRole('timer',{name:/Next reminder in (02:00|01:5)/}).waitFor({timeout:12500});
  assert.equal(await page.getByText('Reminder',{exact:true}).isVisible(),false);
  assert.equal(await page.locator('minima-clock').evaluate(el=>getComputedStyle(el).animationName),'none');
  await electron.evaluate(()=>{const now=Date.now();globalThis.clock.show({since:now,deadline:now+120000,interval:120000,sound:true});});
  await page.getByRole('timer',{name:/Next reminder in (02:00|01:5)/}).waitFor();
  assert.equal(await electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.isAudioMuted()),false);
  await electron.evaluate(()=>{const now=Date.now();globalThis.clock.show({mode:'daily',since:now-300000,deadline:now+1500000,interval:1800000,sound:false});});
  await page.getByRole('timer',{name:/Daily time left (25:00|24:5)/}).waitFor();
  assert.equal(await page.getByText('Daily time left',{exact:true}).isVisible(),true);
  await electron.evaluate(()=>globalThis.clock.show());
  assert.equal(await electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false);
  assert.equal(await electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.isAudioMuted()),true);
  console.log('Original clock face, countdown, drag region, non-focus window and toggle passed.');
}finally{
  if(electron)await electron.close();
  await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
