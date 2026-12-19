import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
import {cp,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {_electron,chromium} from 'playwright';

const scripts=dirname(fileURLToPath(import.meta.url));
const channel=process.argv[2]??'msedge';
if(process.platform!=='win32'||!['msedge','chrome'].includes(channel))throw Error('Use this Windows test with msedge or chrome.');
const shell=join(process.env.WINDIR,'System32','WindowsPowerShell','v1.0','powershell.exe');
const tmp=tmpdir(),root=await mkdtemp(join(tmp,'minima-native-browser-'));
const hostDirectory=join(root,'host');
const extensionDirectory=join(root,'extension');
const electronProfile=join(root,'desktop-profile');
const usingDesktop=process.argv.includes('--desktop');
const endpointFile=join(usingDesktop?electronProfile:root,'focus-native-endpoint.json');
const nonce=randomBytes(8).toString('hex');
const hostName='com.minima.focus.test_'+nonce;
const host=join(hostDirectory,'MinimaFocusHost.exe');
const reports=[];
let context, listener, desktop, board, registered=false;
function script(name,args){
  const result=spawnSync(shell,['-NoProfile','-NonInteractive','-File',join(scripts,name),...args],
    {encoding:'utf8',windowsHide:true,timeout:20000});
  assert.equal(result.status,0,result.stderr||result.stdout||String(result.error??''));
}
function frame(payload){
  const body=Buffer.from(JSON.stringify(payload));
  const head=Buffer.alloc(4);head.writeUInt32LE(body.length);
  return Buffer.concat([head,body]);
}
const extensionIdFor=key=>createHash('sha256').update(Buffer.from(key,'base64')).digest('hex').slice(0,32)
  .replace(/[0-9a-f]/g,hex=>String.fromCharCode(97+parseInt(hex,16)));
async function startEndpoint(serial,expectedOrigin){
  const pipe='\\\\.\\pipe\\minima-focus-'+nonce+String(serial).padStart(4,'0');
  const secret=randomBytes(32).toString('base64url');
  await writeFile(endpointFile,JSON.stringify({pipe,secret}));
  const server=createServer(socket=>{
    let bytes=Buffer.alloc(0);
    socket.on('error',()=>{});
    socket.on('data',chunk=>{
      bytes=Buffer.concat([bytes,chunk]);
      if(bytes.length<4||bytes.length<4+bytes.readUInt32LE(0))return;
      const message=JSON.parse(bytes.subarray(4));
      assert.equal(message.origin,expectedOrigin);
      assert.equal(message.secret,secret);
      const {id,path,report}=message.message;
      assert.equal(report.browser,channel==='msedge'?'edge':'chrome');
      reports.push({path,serial,report});
      socket.end(frame({id,status:200,body:{enabled:true,monitoring:false,serial}}));
    });
  });
  server.listen(pipe);
  await once(server,'listening');
  return server;
}
async function stopEndpoint(server){await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
async function waitFor(probe){
  const deadline=Date.now()+10000;
  while(Date.now()<deadline){if(probe())return;await wait(100);}
  assert.ok(probe(),'Browser did not connect to the isolated Windows host');
}
async function startDesktop(){
  desktop=await _electron.launch({cwd:join(scripts,'..'),args:['.','--user-data-dir='+electronProfile],
    env:{...process.env,MINIMA_TEST_PROFILE:electronProfile,TTS_CACHE_ROUTER_API_KEY:''}});
  board=await desktop.firstWindow();
  await board.evaluate(async()=>{
    const snapshot=await window.minimaAskDot.Activity();
    if(!snapshot.settings.permissions.browser)await window.minimaAskDot.ActivitySave({
      ...snapshot.settings,enabled:false,permissions:{...snapshot.settings.permissions,browser:true},
    });
  });
  await board.waitForFunction(async()=> (await window.minimaAskDot.Activity()).browserConnection?.available===true);
}
try{
  await mkdir(hostDirectory);
  await cp(join(scripts,'..','browser-extension'),extensionDirectory,{recursive:true});
  const manifest=JSON.parse(await readFile(join(extensionDirectory,'manifest.json'),'utf8'));
  const extensionId=extensionIdFor(manifest.key);
  const expectedOrigin='chrome-extension://'+extensionId;
  const transport=join(extensionDirectory,'native-transport.js');
  await writeFile(transport,(await readFile(transport,'utf8')).replaceAll('com.minima.focus',hostName));
  script('Build-FocusHost.ps1',['-OutputFile',host]);
  script('Register-FocusHost.ps1',['-HostExecutable',host,'-InstallDirectory',hostDirectory,'-EndpointFile',endpointFile,'-HostName',hostName,'-ExtensionIds',extensionId]);
  registered=true;
  if(usingDesktop)await startDesktop();
  else listener=await startEndpoint(1,expectedOrigin);
  context=await chromium.launchPersistentContext(join(root,'browser-profile'),{
    channel,headless:false,ignoreDefaultArgs:['--disable-extensions'],
    args:['--disable-background-networking','--no-first-run','--no-default-browser-check',
      ...(channel==='chrome'?['--enable-unsafe-extension-debugging']
        :['--disable-extensions-except='+extensionDirectory,'--load-extension='+extensionDirectory])],
  });
  if(channel==='chrome'){
    const browser=context.browser();
    assert.ok(browser,'No Chromium browser attached to the isolated profile');
    const cdp=await browser.newBrowserCDPSession();
    const installed=await cdp.send('Extensions.loadUnpacked',{path:extensionDirectory});
    assert.equal(installed.id,extensionId);
    await cdp.detach();
  }
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker',{timeout:15000});
  assert.ok(worker.url().startsWith(expectedOrigin+'/'));
  if(process.argv.includes('--permission-page')){
    const page=await context.newPage();
    const address=(channel==='msedge'?'edge':'chrome')+'://extensions/?id='+extensionId;
    await page.goto(address);
    await page.getByText(channel==='msedge'?'Allow in InPrivate':'Allow in Incognito',{exact:false}).first().waitFor({timeout:8000});
    assert.equal(new URL(page.url()).searchParams.get('id'),extensionId);
    assert.equal('options_ui' in manifest,false);
    assert.equal(manifest.action.default_popup,'popup.html');
    await page.close();
    console.log(channel+' opened the exact extension details with the private-window permission.');
  }
  if(usingDesktop){
    const browser=channel==='msedge'?'edge':'chrome';
    await board.waitForFunction(async name=>(await window.minimaAskDot.Activity()).browserConnection?.[name]==='needs-access',browser);
    await desktop.close();desktop=undefined;board=undefined;
    const offline=await worker.evaluate(()=>minimaNative.request('hello',{tabsGranted:false}));
    assert.equal(offline.status,503);
    await startDesktop();
    await board.waitForFunction(async name=>(await window.minimaAskDot.Activity()).browserConnection?.[name]==='needs-access',browser);
    const connected=await worker.evaluate(()=>minimaNative.request('hello',{tabsGranted:false}));
    assert.equal(connected.status,200);
    assert.equal(connected.body.enabled,true);
    assert.equal(connected.body.monitoring,false);
    console.log(channel+' automatically reached real Minima Desktop, detected missing tab access, and reconnected after desktop restart.');
  }else{
  await waitFor(()=>reports.some(({path,serial})=>path==='hello'&&serial===1));
  assert.ok(reports.filter(item=>item.path==='hello').every(item=>item.report.tabsGranted===false));
  await stopEndpoint(listener);listener=undefined;
  const offline=await worker.evaluate(()=>minimaNative.request('hello',{tabsGranted:false}));
  assert.equal(offline.status,503);
  listener=await startEndpoint(2,expectedOrigin);
  const connected=await worker.evaluate(()=>minimaNative.request('hello',{tabsGranted:false}));
  assert.equal(connected.status,200);
  assert.equal(connected.body.serial,2);
  console.log(channel+' accepted the exact development origin and reconnected to restarted local desktop transport without requested tab access.');
  }
}finally{
  if(desktop)await desktop.close();
  if(context)await context.close();
  if(listener)await stopEndpoint(listener);
  try{
    if(registered)script('Unregister-FocusHost.ps1',['-InstallDirectory',hostDirectory,'-HostName',hostName]);
  }finally{
    if(dirname(root)===tmp)await rm(root,{recursive:true,force:true,maxRetries:6,retryDelay:200});
  }
}
