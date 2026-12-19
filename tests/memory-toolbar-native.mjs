
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {_electron} from 'playwright';

const temp=tmpdir(),profile=await mkdtemp(join(temp,'minima-memory-toolbar-'));
let app;
try{
  app=await _electron.launch({args:['.','--user-data-dir='+profile],env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''}});
  const page=await app.firstWindow();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const studio=page.locator('.studio-settings');
  for(const tab of ['Focus','Activity','Privacy & permissions','Connections','Storage & data','About','Memory']){
    await studio.getByRole('button',{name:tab,exact:true}).click();
    const hero=studio.locator('.studio-main .studio-hero');
    await hero.getByRole('heading',{level:1}).waitFor();
    assert.equal(await hero.locator('.studio-kicker').count(),0,tab);
  }
  const memory=studio.getByRole('region',{name:'Learning memory controls'});
  const filters=memory.locator('.mp-memory-filters');
  const search=memory.getByRole('searchbox',{name:'Search concepts'});
  const types=memory.getByRole('combobox',{name:'Memory type'});
  const chapter=memory.getByRole('button',{name:'All chapters',exact:true});
  await chapter.waitFor();
  const size=async(width,height)=>{await app.evaluate(({BrowserWindow},{width,height})=>{
    const win=BrowserWindow.getAllWindows()[0];win.unmaximize();win.setSize(width,height);
  },{width,height});await page.waitForTimeout(120);};
  const draft=await page.evaluate(()=>window.minimaAskDot.MemoryFolders());
  assert.ok(draft.some(folder=>folder.kind==='chapter'));
  await size(1280,820);
  for(const theme of ['night','day']){
    await studio.evaluate((el,theme)=>{el.dataset.theme=theme;},theme);
    const styles=await filters.evaluate(el=>{
      const controls=[el.querySelector('button'),el.querySelector('.mp-memory-search'),el.querySelector('.mp-memory-type')];
      const inner=[el.querySelector('input'),el.querySelector('select')];
      return {outer:controls.map(node=>getComputedStyle(node).borderLeftWidth),heights:controls.map(node=>node.getBoundingClientRect().height),
        inner:inner.map(node=>[getComputedStyle(node).borderLeftWidth,getComputedStyle(node).backgroundColor])};
    });
    assert.ok(styles.outer.every(width=>parseFloat(width)>0&&width===styles.outer[0]));
    assert.ok(styles.heights.every(height=>Math.abs(height-42)<=1));
    assert.deepEqual(styles.inner,[['0px','rgba(0, 0, 0, 0)'],['0px','rgba(0, 0, 0, 0)']]);
    if(process.env.MINIMA_MEMORY_PREVIEW)await filters.screenshot({path:process.env.MINIMA_MEMORY_PREVIEW+'-'+theme+'.png'});
  }
  await search.fill('shell structure');
  await memory.getByRole('button',{name:'Clear concept search',exact:true}).click();
  await search.waitFor();
  assert.equal(await search.inputValue(),'');
  assert.equal(await search.evaluate(el=>el===document.activeElement),true);
  await types.selectOption('strong-points');
  assert.equal(await types.inputValue(),'strong-points');
  await chapter.click();
  const picker=page.getByRole('dialog',{name:'Find a chapter'});
  const item=draft.find(folder=>folder.kind==='chapter');
  await picker.getByRole('searchbox').fill(item.name);
  await picker.getByText(item.name,{exact:true}).first().click();
  await picker.waitFor({state:'detached'});
  assert.equal(await types.inputValue(),'');
  await memory.getByRole('button',{name:'Global',exact:true}).click();
  assert.equal(await memory.locator('.mp-memory-pick').count(),0);
  await memory.getByRole('button',{name:'Chapters',exact:true}).click();
  await size(420,650);
  const scrim=studio.getByRole('button',{name:'Dismiss settings navigation'});
  if(await scrim.isVisible())await scrim.click({position:{x:360,y:50}});
  const overflow=await memory.evaluate(el=>el.scrollWidth-el.clientWidth);
  assert.ok(overflow<=2,'Memory controls should fit a narrow window');
  await memory.getByText('Clear memories',{exact:false}).first().click();
  await memory.getByRole('button',{name:'Clear all memory',exact:true}).click();
  const dialog=page.getByRole('alertdialog',{name:'Clear all memory?'});
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await dialog.waitFor({state:'detached'});
  console.log('Memory toolbar has one outline per control in both themes, fits narrow windows, and retains search, filters and confirmation.');
}finally{
  if(app)await app.close();
  if(dirname(profile)===temp)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
