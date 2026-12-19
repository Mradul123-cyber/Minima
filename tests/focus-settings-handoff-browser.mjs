import assert from 'node:assert/strict';
import {cp,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const channel=process.argv[2]??'chrome';
const tabAccess=process.argv.includes('--tab-access');
const websitePaused=process.argv.includes('--website-paused');
assert.ok(process.platform==='win32'&&['chrome','msedge'].includes(channel));
const tmp=tmpdir(),root=await mkdtemp(join(tmp,'minima-settings-handoff-browser-'));
const extension=join(root,'extension');
let context;
try{
  await cp(fileURLToPath(new URL('../browser-extension/',import.meta.url)),extension,{recursive:true});
  const transport=join(extension,'native-transport.js');
  // Never call the developer's actual desktop app or touch its registry.
  await writeFile(transport,(await readFile(transport,'utf8')).replaceAll("connectNative('com.minima.focus')","connectNative('com.minima.focus.isolated_test')"));
  context=await chromium.launchPersistentContext(join(root,'browser'),{channel,headless:false,ignoreDefaultArgs:['--disable-extensions'],
    args:['--disable-background-networking','--no-first-run','--no-default-browser-check',
      ...(channel==='chrome'?['--enable-unsafe-extension-debugging']:['--disable-extensions-except='+extension,'--load-extension='+extension])],
  });
  if(channel==='chrome'){
    const cdp=await context.browser().newBrowserCDPSession();
    await cdp.send('Extensions.loadUnpacked',{path:extension});
    await cdp.detach();
  }
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker',{timeout:10000});
  const id=randomUUID();
  await worker.evaluate(({id,tabAccess,websitePaused})=>{
    const fakeSession={};
    Object.defineProperty(minimaNative,'session',{get:()=>fakeSession});
    globalThis.testRequests=[];
    minimaNative.request=async(path,report)=>{
      testRequests.push({path,report});
      return path==='hello'
        ? {status:200,body:{enabled:!websitePaused,monitoring:false,[tabAccess?'tabAccessRequest':'privateSettingsRequest']:id}}
        : {status:200,body:{}};
    };
  },{id,tabAccess,websitePaused});
  const scheme=channel==='chrome'?'chrome':'edge';
  const extensionId=new URL(worker.url()).hostname;
  const exact=tabAccess?'chrome-extension://'+extensionId+'/tab-access.html?request='+id:scheme+'://extensions/?id='+extensionId;
  const created=context.waitForEvent('page',{timeout:8000});
  await worker.evaluate(()=>connection(true));
  const page=await created;
  await page.waitForURL(exact,{timeout:8000});
  if(tabAccess){
    await page.getByRole('button',{name:'Allow tab access'}).waitFor({timeout:8000});
    for(let i=0;i<40&&await page.getByRole('button',{name:'Allow tab access'}).isDisabled();i++)await new Promise(resolve=>setTimeout(resolve,75));
    assert.equal(await page.getByRole('button',{name:'Allow tab access'}).isEnabled(),true);
    assert.equal(await worker.evaluate(()=>chrome.permissions.contains({permissions:['tabs']})),false,'The review cannot silently approve tab access');
  }else await page.getByText(channel==='chrome'?'Allow in Incognito':'Allow in InPrivate',{exact:false}).first().waitFor({timeout:8000});
  const reported=await worker.evaluate(async()=>{
    for(let i=0;i<40&&!testRequests.some(item=>item.path==='private-settings');i++)await new Promise(resolve=>setTimeout(resolve,75));
    return testRequests;
  });
  assert.deepEqual(reported.find(item=>item.path==='private-settings')?.report,{id,opened:true});
  assert.equal(reported.find(item=>item.path==='hello').report.tabsGranted,false);
  assert.equal(reported.find(item=>item.path==='hello').report.privateSettingsSupported,true);
  assert.equal(reported.find(item=>item.path==='hello').report.tabAccessSetupSupported,true);
  const before=context.pages().length;
  await worker.evaluate(()=>connection(true));
  assert.equal(context.pages().length,before,'A duplicate delivered handoff must not open a second tab');
  assert.equal(await worker.evaluate(()=>chrome.extension.isAllowedIncognitoAccess()),false,'The button did not grant permission');
  if(tabAccess){
    const closed=page.waitForEvent('close',{timeout:8000});
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await closed;
    assert.equal(await worker.evaluate(()=>chrome.permissions.contains({permissions:['tabs']})),false,'Cancel did not grant tab access');
  }
  console.log(channel+' extension opened its exact '+(tabAccess?'disposable tab-access review':'private-window permission page')+' without changing permission.');
}finally{
  if(context)await context.close();
  if(dirname(root)===tmp)await rm(root,{recursive:true,force:true,maxRetries:6,retryDelay:200});
}
